# nstepAgent 桌面版的辅助脚本

[English](README.md) | 中文

## 给外壳自带的运行环境填下载缓存

`pnpm run clean` 会把 `apps/desktop/.desktop-build` 整个删掉，外壳自带运行环境的下载缓存（`downloads/`，文件名就是锁文件里的 sha256）也在里面。删了以后，从源码起外壳（`pnpm run start:desktop`）和打安装包都要重新下载 Python 解释器和 Python 库；解释器在 GitHub 上、库在 `files.pythonhosted.org` 上，这台机器下不动，表现为启动或打包停住，最后报超时。

所以 `pnpm run clean` 之后先跑一次：

```sh
node tools/desktop/fill-primary-runtime-cache.mjs            # mac-arm64 by default
node tools/desktop/fill-primary-runtime-cache.mjs mac-x64    # another target by name
```

它从 `registry.npmmirror.com`（解释器）和清华镜像（`pypi.tuna.tsinghua.edu.cn`，Python 库）下锁文件里的那几个文件，**逐个核对 `scripts/primary-runtime/lock.json` 里的 sha256**，核对对了才放进缓存；核对不对的不会用，退出码不是 0。Node 的压缩包不走这里（nodejs.org 能下下来），由启动器自己下。已经在缓存里且校验和一致的文件会跳过。

锁文件变了（换版本、增减 Python 库）也要重跑一次。只下载，不启动任何东西。
