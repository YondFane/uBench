# uBench 1.0.76

## 中文

- 在本地项目右侧工具栏打开
  **API 调试**，填写地址或导入 cURL、`.http`、OpenAPI 请求，核对环境后点击**发送**。重放带令牌的请求时，请确认目标地址和授权。

- 在 Git
  **变更**中点击**解决冲突**，逐块选择当前版本、传入版本或手动编辑，再点击**保存并标记已解决**。继续合并前，uBench 会检查暂存区是否还留有冲突标记。

- 在运行面板打开**服务组**，添加服务并设置依赖和健康检查，点击**保存并启动**。下次可**一键启动**，重启前会先检查全组的启动配置。

- 在**聚合日志**中按服务、级别或 trace
  ID 筛选并导出日志。选择一行可跳转到源码，或将其中的链接转为 API 请求草稿。

- 新建或编辑数据库连接时，将**连接环境**设为**生产**。生产连接默认只读并遮盖敏感字段，需要写入时点击**授权写入**并输入连接名，授权有效期为 10 分钟。

## English

- Open **API client** on the right rail of a local project. Enter a URL or import a request from
  cURL, `.http` or OpenAPI, check the environment and choose **Send**. Confirm the destination and
  token use when replaying an authenticated request.

- In Git **Changes**, choose **Resolve conflicts**. Pick the current or incoming version for each
  block, or edit the result, then choose **Save and mark resolved**. uBench checks staged changes
  for remaining conflict markers before continuing the merge.

- Open **Services** in the run panel, add services, set dependencies and health checks, then choose
  **Save and start**. Use **Start group** next time. Restarts check the entire group's launch
  settings first.

- Open **Logs** to filter by service, level or trace ID and export the results. Select a line to
  jump to source or open a link as an API request draft.

- When adding or editing a database connection, set **Environment** to **Prod**. Production
  connections start read-only with sensitive fields masked. Choose **Allow writes** and enter the
  connection name to enable writes for ten minutes.
