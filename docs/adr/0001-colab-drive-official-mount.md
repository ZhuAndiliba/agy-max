# Colab 主机默认用官方挂载接 Google Drive，rclone 只作高级选项

Colab 运行时用完即弃，Google Drive 是 Colab 主机唯一的持久存储。默认走官方 `colab drivemount`，用户什么都不用配。代价有两个：每开一台新的运行时都要在浏览器里点一次同意（2026-12-06 实测两台 T4 都要点）；而且只能挂 Colab 登录账号自己的 Drive。rclone 加用户自己的 OAuth 客户端可以免点、也能挂任意账号，但每个用户都得先在 Google Cloud 建项目，并把应用发布为正式版（测试状态下的授权每 7 天就会失效）。agy-max 要给所有人用，所以 rclone 只作为高级选项。

## Considered Options

- **rclone 加自有客户端作为默认**：免点、可挂任意账号，但配置门槛太高，普通用户走不完那十几步。
- **rclone 加 colab CLI 自带的公共客户端**（easycolab 的做法）：调用 Drive API 会返回 403 SERVICE_DISABLED。
- **rclone 自带的共享客户端**：额度由全球用户共用，而且 2026 年内会停用。
- **agy-max 自带 OAuth 客户端**：读写整个 Drive 的权限属于 Google 的受限范围，要过安全审核。

## Consequences

- 官方挂载写小文件比本地盘慢约 10 倍（2000 个 4KB 文件：19 秒对 1.9 秒），代码目录可以直接放在上面；rclone 慢得多（本机实测 200 个 4KB 文件要 36–113 秒），走高级选项时就不能这么放。
- 走 rclone 时，令牌放在运行时上，运行时上的任何代码都能读到它。
