# nstepAgent desktop helpers

English | [中文](README.zh.md)

## Fill the download cache of the runtime the shell ships

`pnpm run clean` removes all of `apps/desktop/.desktop-build`, and the download cache of the runtime the shell ships (`downloads/`, one file per sha256 in the lock) is inside it. After that, starting the shell from source (`pnpm run start:desktop`) and packaging the installer both download the Python interpreter and the Python libraries again; the interpreter is on GitHub and the libraries on `files.pythonhosted.org`, and this machine cannot finish those downloads, so the launch or the packaging stops and ends with a timeout.

So run this once after every `pnpm run clean`:

```sh
node tools/desktop/fill-primary-runtime-cache.mjs            # mac-arm64 by default
node tools/desktop/fill-primary-runtime-cache.mjs mac-x64    # another target by name
```

It downloads the files the lock names from `registry.npmmirror.com` (the interpreter) and the Tsinghua mirror (`pypi.tuna.tsinghua.edu.cn`, the Python libraries), **checks each one against the sha256 in `scripts/primary-runtime/lock.json`**, and only then puts it into the cache; a file whose checksum does not match is not used and the exit code is not 0. The Node archive keeps its own address (nodejs.org downloads fine here) and is left to the launcher. A file that is already cached with a matching checksum is skipped.

Run it again when the lock changes (another version, Python libraries added or removed). It downloads only and starts nothing.
