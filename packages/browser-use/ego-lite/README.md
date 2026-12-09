---
description: "Finds the ego-browser command, runs one script in the ego lite browser, and reads back what it reports; for the packages that give an agent browser tools and that open a link for the learner."
kind: "package-library"
---

# @deepseek-ai/dsh-ego-lite

English | [中文](README.zh.md)

## Summary

ego lite is the Chromium-based agent browser that runs beside the application. This library is the one way DSH talks to it: it finds the `ego-browser` command, hands one script to `ego-browser nodejs`, and reads back the report the script prints. It holds no state: every call is one process, and the call names the task space it works in.

## Table of Contents

- [Use this package](#use-this-package)
- [The script](#the-script)
- [Failures](#failures)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

`runEgoLite(request, options, signal)` runs one request and answers with what the browser reported. A request names one task space, given by the identifier remembered from an earlier run and by its name; a `show` request names the space pages are kept for the person in. The options name the command and the ceiling of one run in milliseconds (60000 when unsaid); a page also waits that long for its navigation.

| Request | What the browser does | Report |
|---|---|---|
| `open` | Opens the space's page at the address | `page`, with the page's structure |
| `read` | Reads the page's text, or its structure when `structure` is set | `text`, or `page` |
| `act` | Clicks or fills one element | `page`, with the structure after a click and without it after a fill |
| `screenshot` | Writes a PNG of the page to `path` | `image` |
| `close` | Ends the labels of the space and closes it | `closed` |
| `show` | Opens one page for the person and hands the space over | `shown` |

`showInEgoLite(url, options, signal)` is the `show` request in the task space named `nstepAgent`. Pages opened for the person before stay open beside the new one.

The command is looked up on the `PATH` and then in `~/.local/bin`, `/opt/homebrew/bin`, and `/usr/local/bin`; on Windows only its `.exe` is looked for. A `command` that contains a path separator is taken as it is.

### The task space

A script finds its space by the identifier it remembers and, failing that, by its name; it creates the space when neither is found. A space the person took over is left with them: the run answers `taken-over` and touches no page.

-----

<a id="the-script"></a>
## The script

`egoLiteScript(request)` is the source handed to the browser: `egoLiteMain` serialized with the request bound to it. The function is self-contained for that reason: it names its parameters and nothing else. The script reports on one line that starts with `EGO_LITE_REPORT_PREFIX`, and `readEgoReport` reads that line out of everything a run printed, refusing a report whose kind or fields it does not know.

-----

<a id="failures"></a>
## Failures

Every failure is an `EgoLiteError` with one code. `EGO_LITE_NOT_INSTALLED`: no command was found and nothing ran. `EGO_LITE_FAILED`: the run ended in an error, the browser's own or its own start. `EGO_LITE_TIMEOUT`: the run did not end within its ceiling and was killed. A signal that fires ends the run and hands the caller its reason.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Consumer-visible gap** — ending a run does not withdraw an action the browser already received: a click or a navigation that was sent may still happen in the page.
- **Consumer-visible gap** — a script keeps at most 2 MiB of each output stream, and a report that a longer stream cuts is read as a run that reported nothing.
- **Maintainer constraint** — `egoLiteMain` must stay self-contained. It cannot import, and it cannot name a module-level constant: what it needs is passed in.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

The script is tested by running the generated source in a Node of its own, over stubbed browser globals (`tests/script.spec.ts`); the process handling is tested against a stand-in command (`tests/gateway.spec.ts`). Neither test starts ego lite.

</details>
