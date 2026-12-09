# Agent Note: 工作区文件读取权限

Status: implemented

[English](2026-09-09-workspace-file-read-authority.md) | 中文

## Problem

Workspace Files 同时提供文件内容与工作区导航。对所有操作应用工作区包含限制，会在 Session 文件系统后端之上形成第二套读取策略，并阻止用户预览同一 Session 在工作区外可读的路径。HTML 预览还需要直接读取相对 JavaScript 与样式表文件，包括含 `..` 的路径，而启用脚本的文档可以使用浏览器网络。

## Decision

`read`、`readBytes` 与 `stat` 继承被寻址 Session 的文件系统后端读取权限。工作区根是输入相对路径的基准，而不是读取边界；只要后端允许，就可以读取绝对路径和离开工作区的相对路径。服务仍要求普通文件、拒绝符号链接，并应用文本和字节上限。

`list` 与 `changes` 仍以工作区为根，因为它们暴露工作区导航和观察，而不是读取一个具名文件。两者接受解析到根内、或路径由根逐级向下写出的目录，并拒绝其他目录；[工作区根外的目录链接](2026-11-20-workspace-directory-links-outside-root.zh.md)拥有该规则。

带 `baseFile` 的 `readBytes` 从基准文件所在目录解析相对路径。因此，只要 Session 后端允许，`..` 路径就可以读取工作区外的 JavaScript 或 CSS。

[Workspace Files 服务](2026-09-05-workspace-files-service.zh.md)负责分页、文件检查、列举和观察。

## Alternatives considered

**把所有操作限制在工作区内。** 这会让预览采用比 Session 文件系统后端更窄的策略，阻止读取明确寻址的可读文件，并使位于外部资源旁的 HTML 无法渲染。操作本身代表工作区时，仍保留工作区检查。

**允许根外读取，但阻断 iframe 的全部网络。** 更严格的 CSP 可以降低数据外传风险，但也会拒绝静态 HTML 预览有意保留的外部资源与网络行为。不透明 sandbox 保护父应用，但不承诺网络隔离。

## Consequences

持有有效 Session 文件地址的调用方可以接收 Session 文件系统后端允许读取的每个普通文件的字节，包括工作区外文件。工作区外文件不会产生 `changes` 帧，因此其预览需要显式刷新才能观察更新。
