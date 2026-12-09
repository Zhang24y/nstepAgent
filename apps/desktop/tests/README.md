# Desktop local verification

English | [中文](README.zh.md)

## Summary

This guide covers manual fault-report verification with a packaged client. The unit tests run through the repository test command.

## Table of Contents

- [Fault-report verification](#verification-diagnostics)

<a id="verification-diagnostics"></a>

## Fault-report verification

See [recovery and diagnostics](../docs/diagnostics/README.md) for product behavior and limitations.

Use a disposable profile and separate Electron `userData` with the actual packaged client. Construct a minimal local bundle with `package.json`, `dsh.bundle.patch` pointing to `cordis.patch.yml`, and an optional plugin module; archive it as a local `.tgz`. These packages deliberately break the application and must not be published or installed in a daily profile.

Exercise import and plugin-initialization exceptions, an asynchronous exception after `appReady`, and a nonzero Host exit. A patch disabling the `agent`, `session`, `llm`, and `tools` providers exercises missing-service diagnostics. To exercise recovery, add that bundle to the profile's `dsh.profile.bundles`, then restart the same profile. Runtime scenarios require observing actual client readiness; `appReady` alone does not establish that the window is visible.

Check the original error and cause or exit code, file retrieval from the native dialog, and startup after plugin recovery. Record the package version and source commit; successful package generation alone does not establish client functionality. Restore protocol associations and stop test processes afterward.
