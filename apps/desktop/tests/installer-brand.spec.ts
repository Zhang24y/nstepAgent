/** The Windows installer artwork: the committed images, how they are composed, and what they show. */
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import {
  ASSET_OUTPUT_DIRECTORY, BRAND_LAYOUT, INSTALLER_ASSETS, INSTALLER_TEXT_COLOURS, LOGICAL_SIZE, SIDEBAR_LAYOUT,
  TILE_CORNER_RADIUS, TILE_EDGE, TILE_SOURCE, WORDMARK_SOURCE, WORDMARK_UNITS_PER_EM, assetDocument, brandDocument,
  renderInstallerAssets, sidebarDocument, tileArtwork, wordmarkOutline, type InstallerAsset,
} from '../scripts/render-installer-brand.ts'

/** Signature and first-chunk header of a PNG; byte 21 is the colour type and byte 28 the interlace method. */
const PNG_IHDR = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])

/** The decoded pixels of one committed image, as RGBA rows. */
interface Pixels {
  readonly width: number
  readonly height: number
  readonly data: Buffer
}

async function committed(asset: InstallerAsset): Promise<Pixels> {
  const { data, info } = await sharp(join(ASSET_OUTPUT_DIRECTORY, asset.file)).ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, data }
}

/** RGBA of one pixel. */
function pixel(image: Pixels, x: number, y: number): readonly [number, number, number, number] {
  const at = (y * image.width + x) * 4
  return [
    image.data.readUInt8(at), image.data.readUInt8(at + 1),
    image.data.readUInt8(at + 2), image.data.readUInt8(at + 3),
  ]
}

/** `RRGGBB` of a pixel. */
function colour(image: Pixels, x: number, y: number): string {
  return pixel(image, x, y).slice(0, 3).map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase()
}

/** Horizontal extent of the fully opaque pixels on the rows from `top` down. */
function opaqueSpan(image: Pixels, top: number): { left: number; right: number } {
  let left = image.width
  let right = -1
  for (let y = top; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (pixel(image, x, y)[3] === 255) {
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
    }
  }
  return { left, right }
}

/** Number of pixels of one exact colour. */
function count(image: Pixels, hex: string): number {
  let total = 0
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) if (colour(image, x, y) === hex) total++
  }
  return total
}

function byFile(file: string): InstallerAsset {
  const asset = INSTALLER_ASSETS.find(candidate => candidate.file === file)
  if (asset === undefined) throw new Error(`no installer asset ${file}`)
  return asset
}

/** Share of the RGBA bytes in which two renders of one image differ by more than a rounding step. */
async function visiblyChangedShare(fresh: Buffer, shipped: Buffer): Promise<number> {
  const [a, b] = await Promise.all([
    sharp(fresh).ensureAlpha().raw().toBuffer(), sharp(shipped).ensureAlpha().raw().toBuffer(),
  ])
  let changed = 0
  for (let at = 0; at < a.length; at++) {
    if (Math.abs(a.readUInt8(at) - b.readUInt8(at)) > 24) changed++
  }
  return changed / a.length
}

describe('Windows installer artwork', () => {
  it('ships every image at its declared pixel size, with alpha only where the installer flattens it', () => {
    for (const asset of INSTALLER_ASSETS) {
      const size = LOGICAL_SIZE[asset.kind]
      const png = readFileSync(join(ASSET_OUTPUT_DIRECTORY, asset.file))
      expect(png.subarray(0, PNG_IHDR.length)).toEqual(PNG_IHDR)
      expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) })
        .toEqual({ width: size.width * asset.scale, height: size.height * asset.scale })
      // 8-bit samples; colour type 6 is RGBA and 2 is RGB; neither image is interlaced.
      expect([png.readUInt8(24), png.readUInt8(25), png.readUInt8(28)])
        .toEqual([8, asset.kind === 'brand' ? 6 : 2, 0])
    }
  })

  it('is exactly the set of PNGs the Windows preparation converts to bitmaps', () => {
    const script = readFileSync(new URL('../scripts/prepare-windows-installer.ps1', import.meta.url), 'utf8')
    // The asset names of the conversion loop; an unreadable loop yields no names and fails the comparison.
    const names = /foreach \(\$asset in @\(([^)]*)\)\)/u.exec(script)?.[1] ?? ''
    const converted = [...names.matchAll(/'([^']+)'/gu)].map(match => `${match[1]}.png`)
    expect(converted.sort()).toEqual([...INSTALLER_ASSETS].map(asset => asset.file).sort())
  })

  it('draws the tile from the source\'s own rect and mark, and the name in the theme\'s text colour', async () => {
    const tile = await readFile(TILE_SOURCE, 'utf8')
    const wordmark = await readFile(WORDMARK_SOURCE, 'utf8')
    const marks = [...tile.matchAll(/<path\b[^>]*>/gu)].map(match => match[0])
    expect(marks).toHaveLength(2)
    expect(tileArtwork(tile).fill).toBe('#1C2230')
    const { x, y, edge } = BRAND_LAYOUT.tile
    const radius = String(TILE_CORNER_RADIUS * edge / TILE_EDGE)
    const outline = wordmarkOutline(wordmark)
    const scale = BRAND_LAYOUT.wordmark.fontSize / WORDMARK_UNITS_PER_EM
    const left = BRAND_LAYOUT.wordmark.centerX - (outline.viewBox[0] + outline.viewBox[2] / 2) * scale
    const baseline = BRAND_LAYOUT.wordmark.baseline
    for (const theme of ['light', 'dark'] as const) {
      const document = brandDocument(tile, wordmark, theme)
      expect(document.startsWith('<svg width="600" height="196" viewBox="0 0 600 196"')).toBe(true)
      expect(document).toContain(
        `<rect x="${String(x)}" y="${String(y)}" width="${String(edge)}" height="${String(edge)}" rx="${radius}" fill="#1C2230"/>`,
      )
      // The mark keeps the source's paths, so the installer shows the tile the application ships.
      for (const mark of marks) expect(document).toContain(mark)
      expect(document).toContain(`fill="${INSTALLER_TEXT_COLOURS[theme]}" d="${outline.data.slice(0, 40)}`)
    }
    // The outline's bounding box is centred on the tile's axis, with its baseline where the layout puts it.
    expect(brandDocument(tile, wordmark, 'light')).toContain(
      `<path transform="translate(${String(left)} ${String(baseline)}) scale(${String(scale)})"`,
    )
  })

  it('gives the uninstaller sidebar an opaque ground and no name', async () => {
    const tile = await readFile(TILE_SOURCE, 'utf8')
    const wordmark = await readFile(WORDMARK_SOURCE, 'utf8')
    const sidebar = sidebarDocument(tile)
    const { x, y, edge } = SIDEBAR_LAYOUT.tile
    expect(sidebar.startsWith('<svg width="164" height="314" viewBox="0 0 164 314"')).toBe(true)
    expect(sidebar).toContain(`<rect width="164" height="314" fill="${SIDEBAR_LAYOUT.background}"/>`)
    expect(sidebar).toContain(
      `<rect x="${String(x)}" y="${String(y)}" width="${String(edge)}" height="${String(edge)}"`,
    )
    expect(sidebar).not.toContain('<path transform=')
    // The sidebar ignores the theme and needs no wordmark; a brand image follows its theme.
    expect(assetDocument(byFile('uninstaller-sidebar.png'), tile, '')).toBe(sidebar)
    expect(assetDocument(byFile('brand-dark-2x.png'), tile, wordmark)).toBe(brandDocument(tile, wordmark, 'dark'))
  })

  it('fails loudly on sources without the parts it draws', async () => {
    const tile = await readFile(TILE_SOURCE, 'utf8')
    const shadow = '<g filter="url(#filter0_d_1637_371)">'
    const rect = '<rect fill="#000000"/>'
    const artwork = '<g filter="url(#filter1_ddi_1637_371)">'
    const noWordmark = /needs a viewBox of four numbers and one path/u
    expect(() => tileArtwork(tile.replace(shadow, '<g>'))).toThrow(/no shadowed tile group/u)
    expect(() => tileArtwork(`<svg>${shadow}</g></svg>`)).toThrow(/no tile rect with a fill/u)
    expect(() => tileArtwork(`<svg>${shadow}${rect}</g></svg>`)).toThrow(/no artwork group/u)
    expect(() => tileArtwork(`<svg>${shadow}${rect}</g>${artwork}</svg>`)).toThrow(/artwork group is not closed/u)
    expect(() => wordmarkOutline('<svg><path d="M0 0Z"/></svg>')).toThrow(noWordmark)
    expect(() => wordmarkOutline('<svg viewBox="0 0 10 10"></svg>')).toThrow(noWordmark)
    expect(() => wordmarkOutline('<svg viewBox="0 0 10 10"><path d="M0 0Z"/><path d="M1 1Z"/></svg>'))
      .toThrow(noWordmark)
    expect(() => wordmarkOutline('<svg viewBox=". . . ."><path d="M0 0Z"/></svg>')).toThrow(/viewBox must hold numbers/u)
  })

  it('carries the product\'s colours, with the name centred under the tile', async () => {
    const tile = await readFile(TILE_SOURCE, 'utf8')
    // The fills of the tile's rect and of the mark's two paths; the root element's `none` is not one of them.
    const fills = [...tile.matchAll(/<(?:rect|path)\b[^>]*\bfill="([^"]+)"/gu)].map(match => match[1])
    expect(fills).toEqual(['#1C2230', '#F5F3EC', '#F5B544'])
    const [ink = '', paper = '', amber = ''] = fills
    const tileRight = BRAND_LAYOUT.tile.x + BRAND_LAYOUT.tile.edge
    for (const file of ['brand.png', 'brand-2x.png', 'brand-dark.png', 'brand-dark-2x.png']) {
      const asset = byFile(file)
      const scale = asset.scale
      const image = await committed(asset)
      // Transparent ground: the installer's own background shows through around the artwork.
      expect(pixel(image, 0, 0)[3]).toBe(0)
      expect(pixel(image, image.width - 1, image.height - 1)[3]).toBe(0)
      // Above the mark, the centre column of the tile is the tile's own colour.
      const top = (BRAND_LAYOUT.tile.y + 20) * scale
      expect(colour(image, BRAND_LAYOUT.wordmark.centerX * scale, top)).toBe(ink.slice(1))
      expect(count(image, paper.slice(1))).toBeGreaterThan(100 * scale * scale)
      expect(count(image, amber.slice(1))).toBeGreaterThan(100 * scale * scale)
      // The name sits below the tile, about as wide as it, and is centred on the tile's axis.
      const span = opaqueSpan(image, (BRAND_LAYOUT.tile.y + BRAND_LAYOUT.tile.edge) * scale)
      expect(span.left).toBeGreaterThan((BRAND_LAYOUT.tile.x - 40) * scale)
      expect(span.right).toBeLessThan((tileRight + 40) * scale)
      expect(Math.abs((span.left + span.right) / 2 - BRAND_LAYOUT.wordmark.centerX * scale)).toBeLessThan(1.5)
      expect(count(image, INSTALLER_TEXT_COLOURS[asset.theme].slice(1))).toBeGreaterThan(200 * scale * scale)
    }
    const sidebar = await committed(byFile('uninstaller-sidebar.png'))
    expect(colour(sidebar, 0, 0)).toBe(SIDEBAR_LAYOUT.background.slice(1))
    expect(colour(sidebar, sidebar.width - 1, sidebar.height - 1)).toBe(SIDEBAR_LAYOUT.background.slice(1))
    expect(colour(sidebar, 82, SIDEBAR_LAYOUT.tile.y + 20)).toBe(ink.slice(1))
    expect(count(sidebar, paper.slice(1))).toBeGreaterThan(100)
    expect(count(sidebar, amber.slice(1))).toBeGreaterThan(100)
  })

  it('is what the generator renders from the current sources', async () => {
    const images = await renderInstallerAssets(await readFile(TILE_SOURCE, 'utf8'), await readFile(WORDMARK_SOURCE, 'utf8'))
    expect(images.map(image => image.asset)).toEqual(INSTALLER_ASSETS)
    for (const { asset, png } of images) {
      const shipped = readFileSync(join(ASSET_OUTPUT_DIRECTORY, asset.file))
      // The same encoder reproduces the committed bytes; another platform's may only antialias differently.
      if (!png.equals(shipped)) expect(await visiblyChangedShare(png, shipped)).toBeLessThan(0.005)
    }
  })
})
