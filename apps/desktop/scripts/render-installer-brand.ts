/**
 * Render the artwork of the Windows installer and uninstaller from the product's tile and name.
 *
 * NSIS embeds bitmaps, so the five PNGs under `installer/assets/` are committed: `brand`,
 * `brand-2x`, `brand-dark` and `brand-dark-2x` fill the 600×196 area above the path field of the
 * installer's welcome, progress and finish pages, and `uninstaller-sidebar` is the left column of
 * the uninstaller's welcome and finish pages. `scripts/prepare-windows-installer.ps1` flattens the
 * brand images onto the theme's background colour and writes the BMPs that NSIS embeds.
 *
 * Each image shows the application tile of `resources/icon.svg`; the brand images add the product
 * name outlined in `installer/assets/wordmark.svg`. The tile is the same in both themes. The
 * committed PNGs are the output; rerun `pnpm run render:installer-brand` in `apps/desktop` after
 * either source changes.
 * @module render-installer-brand
 */

import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

/** Vector source owned by the desktop application; 1104 units square, the tile inset with a drop shadow. */
export const TILE_SOURCE = fileURLToPath(new URL('../resources/icon.svg', import.meta.url))

/** The product name as outlines, in the units of its own font. */
export const WORDMARK_SOURCE = fileURLToPath(new URL('../installer/assets/wordmark.svg', import.meta.url))

/** Directory the generated PNGs are committed to. */
export const ASSET_OUTPUT_DIRECTORY = fileURLToPath(new URL('../installer/assets/', import.meta.url))

/** The installer's two themes (`installer/theme.nsh`). */
export type InstallerTheme = 'light' | 'dark'

/** One committed image. */
export interface InstallerAsset {
  /** File name inside `installer/assets/`. */
  readonly file: string
  /** `brand` is the tile above the name on a transparent ground; `sidebar` is the tile on the uninstaller's surface. */
  readonly kind: 'brand' | 'sidebar'
  /** Output pixels per logical pixel; NSIS stretches the 2x bitmaps above 96 DPI. */
  readonly scale: 1 | 2
  /** Installer theme the image is drawn for. */
  readonly theme: InstallerTheme
}

/** The images NSIS embeds, in the order `prepare-windows-installer.ps1` lists them. */
export const INSTALLER_ASSETS: readonly InstallerAsset[] = [
  { file: 'brand.png', kind: 'brand', scale: 1, theme: 'light' },
  { file: 'brand-2x.png', kind: 'brand', scale: 2, theme: 'light' },
  { file: 'brand-dark.png', kind: 'brand', scale: 1, theme: 'dark' },
  { file: 'brand-dark-2x.png', kind: 'brand', scale: 2, theme: 'dark' },
  { file: 'uninstaller-sidebar.png', kind: 'sidebar', scale: 1, theme: 'light' },
]

/** Logical size of each image at 96 DPI. */
export const LOGICAL_SIZE = {
  brand: { width: 600, height: 196 },
  sidebar: { width: 164, height: 314 },
} as const

/** Text colours of the two installer themes: the wordmark takes that of the theme it is drawn for. */
export const INSTALLER_TEXT_COLOURS: Readonly<Record<InstallerTheme, string>> = { light: '#0F1115', dark: '#FFFFFF' }

/** Placement of the brand area at 96 DPI: the tile above the name, both centred on the 600-pixel width. */
export const BRAND_LAYOUT = {
  tile: { x: 231, y: 14, edge: 138 },
  wordmark: { centerX: 300, baseline: 184, fontSize: 34 },
} as const

/** Placement of the uninstaller sidebar at 96 DPI: the tile centred in the 164-pixel column. */
export const SIDEBAR_LAYOUT = { tile: { x: 18, y: 86, edge: 128 }, background: '#F3F4F6' } as const

/** Tile edge in source units. */
export const TILE_EDGE = 1024

/** Tile inset in the source canvas; the drop shadow occupies the surrounding band. */
const TILE_INSET = { x: 40, y: 32 } as const

/** Corner radius in source units, matching `apps/desktop/resources/icon-macos.svg`. */
export const TILE_CORNER_RADIUS = 230

/** Units per em of the wordmark's outlines. */
export const WORDMARK_UNITS_PER_EM = 1000

/** Density at which the source's own 1:1 scale renders. */
const SOURCE_DENSITY = 72

/** Samples per output pixel along each axis before reduction. */
const RENDER_SCALE = 4

/** The shadowed tile group of the source; its rect carries the tile colour. */
const TILE_SHADOW_GROUP = '<g filter="url(#filter0_d_1637_371)">'

/** The artwork group inside the tile. */
const TILE_ARTWORK_GROUP = '<g filter="url(#filter1_ddi_1637_371)">'

const TILE_RECT_FILL = /<rect\b[^>]*\bfill="([^"]+)"/u

const WORDMARK_VIEWBOX = /<svg\b[^>]*\bviewBox="(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)"/u

const WORDMARK_OUTLINE = /<path\b[^>]*\bd="([^"]+)"/gu

/** The application tile as the installer draws it. */
export interface TileArtwork {
  /** Fill of the source's tile rect. */
  readonly fill: string
  /** Children of the source's artwork group, verbatim. */
  readonly markup: string
}

/** The product name as one outlined path. */
export interface WordmarkOutline {
  /** Bounding box of the outlines in font units: x, y, width and height; the baseline is y = 0. */
  readonly viewBox: readonly [number, number, number, number]
  /** Path data in font units. */
  readonly data: string
}

/**
 * Read the tile colour and the mark out of the application tile source.
 * @param source - complete `icon.svg` document.
 * @returns the tile rect's fill and the artwork group's children.
 */
export function tileArtwork(source: string): TileArtwork {
  const trimmed = source.trim()
  const shadow = trimmed.indexOf(TILE_SHADOW_GROUP)
  if (shadow < 0) throw new Error('installer brand: the tile source has no shadowed tile group')
  const fill = TILE_RECT_FILL.exec(trimmed.slice(shadow))?.[1]
  if (fill === undefined) throw new Error('installer brand: the tile source has no tile rect with a fill')
  const artwork = trimmed.indexOf(TILE_ARTWORK_GROUP)
  if (artwork < 0) throw new Error('installer brand: the tile source has no artwork group')
  const inner = trimmed.slice(artwork + TILE_ARTWORK_GROUP.length)
  const end = inner.indexOf('</g>')
  if (end < 0) throw new Error('installer brand: the artwork group is not closed')
  return { fill, markup: inner.slice(0, end).trim() }
}

/**
 * Read the bounding box and the outline out of the wordmark source.
 * @param source - complete `wordmark.svg` document.
 * @returns the viewBox and the data of its single path.
 */
export function wordmarkOutline(source: string): WordmarkOutline {
  const box = WORDMARK_VIEWBOX.exec(source)
  const paths = [...source.matchAll(WORDMARK_OUTLINE)]
  // The data of the only path; a document with no path or with several is not the wordmark.
  const data = paths.length === 1 ? paths[0]?.[1] : undefined
  if (box === null || data === undefined) {
    throw new Error('installer brand: the wordmark needs a viewBox of four numbers and one path')
  }
  return {
    viewBox: [wordmarkUnit(box[1]), wordmarkUnit(box[2]), wordmarkUnit(box[3]), wordmarkUnit(box[4])],
    data,
  }
}

/** Parse one viewBox number. */
function wordmarkUnit(value: string | undefined): number {
  const number = Number(value)
  if (value === undefined || !Number.isFinite(number)) throw new Error('installer brand: the wordmark viewBox must hold numbers')
  return number
}

/** SVG root of a document of the given logical size. */
function documentRoot(width: number, height: number): string {
  return `<svg width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(width)} ${String(height)}"`
    + ' xmlns="http://www.w3.org/2000/svg">'
}

/** Draw the application tile as a rounded square of the given edge at the given point. */
function tileAt(artwork: TileArtwork, x: number, y: number, edge: number): string {
  const scale = edge / TILE_EDGE
  return `<rect x="${String(x)}" y="${String(y)}" width="${String(edge)}" height="${String(edge)}"`
    + ` rx="${String(TILE_CORNER_RADIUS * scale)}" fill="${artwork.fill}"/>`
    + `<g transform="translate(${String(x)} ${String(y)}) scale(${String(scale)})`
    + ` translate(${String(-TILE_INSET.x)} ${String(-TILE_INSET.y)})">${artwork.markup}</g>`
}

/** Draw the wordmark with the centre of its bounding box on `centerX` and its baseline on `baseline`. */
function wordmarkAt(outline: WordmarkOutline, centerX: number, baseline: number, fontSize: number, fill: string): string {
  const scale = fontSize / WORDMARK_UNITS_PER_EM
  const left = centerX - (outline.viewBox[0] + outline.viewBox[2] / 2) * scale
  return `<path transform="translate(${String(left)} ${String(baseline)}) scale(${String(scale)})" fill="${fill}" d="${outline.data}"/>`
}

/**
 * Compose the brand area for one installer theme.
 * @param tile - complete `icon.svg` document.
 * @param wordmark - complete `wordmark.svg` document.
 * @param theme - installer theme whose text colour the name takes.
 * @returns an SVG document of 600×196 units on a transparent ground.
 */
export function brandDocument(tile: string, wordmark: string, theme: InstallerTheme): string {
  const { width, height } = LOGICAL_SIZE.brand
  return documentRoot(width, height)
    + tileAt(tileArtwork(tile), BRAND_LAYOUT.tile.x, BRAND_LAYOUT.tile.y, BRAND_LAYOUT.tile.edge)
    + wordmarkAt(
      wordmarkOutline(wordmark), BRAND_LAYOUT.wordmark.centerX, BRAND_LAYOUT.wordmark.baseline,
      BRAND_LAYOUT.wordmark.fontSize, INSTALLER_TEXT_COLOURS[theme],
    )
    + '</svg>'
}

/**
 * Compose the uninstaller sidebar.
 * @param tile - complete `icon.svg` document.
 * @returns an opaque SVG document of 164×314 units.
 */
export function sidebarDocument(tile: string): string {
  const { width, height } = LOGICAL_SIZE.sidebar
  return documentRoot(width, height)
    + `<rect width="${String(width)}" height="${String(height)}" fill="${SIDEBAR_LAYOUT.background}"/>`
    + tileAt(tileArtwork(tile), SIDEBAR_LAYOUT.tile.x, SIDEBAR_LAYOUT.tile.y, SIDEBAR_LAYOUT.tile.edge)
    + '</svg>'
}

/**
 * The SVG document of one committed image.
 * @param asset - the image to compose.
 * @param tile - complete `icon.svg` document.
 * @param wordmark - complete `wordmark.svg` document.
 * @returns the document at the image's logical size.
 */
export function assetDocument(asset: InstallerAsset, tile: string, wordmark: string): string {
  return asset.kind === 'brand' ? brandDocument(tile, wordmark, asset.theme) : sidebarDocument(tile)
}

/**
 * Rasterize one image from its document.
 * @param document - output of {@link assetDocument}.
 * @param asset - the image the document belongs to.
 * @returns the PNG bytes: RGBA for the brand images, RGB for the opaque sidebar.
 */
async function renderPng(document: string, asset: InstallerAsset): Promise<Buffer> {
  const { width, height } = LOGICAL_SIZE[asset.kind]
  // A separate raster at full resolution keeps the vector edges for the downsampling step.
  const raster = await sharp(Buffer.from(document), { density: SOURCE_DENSITY * RENDER_SCALE * asset.scale })
    .png()
    .toBuffer()
  const image = sharp(raster).resize(width * asset.scale, height * asset.scale)
  return (asset.kind === 'sidebar' ? image.removeAlpha() : image).png({ compressionLevel: 9 }).toBuffer()
}

/**
 * Render every committed image.
 * @param tile - complete `icon.svg` document.
 * @param wordmark - complete `wordmark.svg` document.
 * @returns one PNG per {@link INSTALLER_ASSETS} entry, in declaration order.
 */
export async function renderInstallerAssets(
  tile: string, wordmark: string,
): Promise<readonly { asset: InstallerAsset; png: Buffer }[]> {
  return Promise.all(INSTALLER_ASSETS.map(async asset => ({
    asset,
    png: await renderPng(assetDocument(asset, tile, wordmark), asset),
  })))
}

async function main(): Promise<void> {
  const images = await renderInstallerAssets(await readFile(TILE_SOURCE, 'utf8'), await readFile(WORDMARK_SOURCE, 'utf8'))
  await Promise.all(images.map(async ({ asset, png }) => {
    await writeFile(resolve(ASSET_OUTPUT_DIRECTORY, asset.file), png)
  }))
  console.info(`installer brand: wrote ${images.map(image => image.asset.file).join(', ')} to ${ASSET_OUTPUT_DIRECTORY}`)
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) await main()
