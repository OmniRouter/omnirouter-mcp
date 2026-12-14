# OmniRouter MCP · 本地图片和视频工具

使用 Node.js 22 或更高版本，无需安装 npm 依赖。程序通过标准输入输出与 MCP 客户端通信，不开启网络监听。请保持本目录完整。

## Quick start

Use Node.js 22+ and a local stdio MCP client. Run `node client-config.mjs` inside the extracted directory and merge the printed server entry into your client configuration. No npm install is needed. Start with `list_models` and `get_model` without a key. For paid requests, supply your own `OMNI_API_KEY` through a secure process environment, confirm the cost limit and keep the original order ID. Check the original task after a timeout. Do not resubmit.

[API documentation](https://omnirouter.omniailabg.com/omni-router/docs) · [Integration guide](https://omnirouter.omniailabg.com/omni-router/docs/integrations)

## 连接

1. 在此目录运行 `node client-config.mjs`，它只打印本机 Node 和程序路径。把输出中的 `omnirouter` 对象合并进客户端已有的 `mcpServers`。如需手动填写，命令为 `node`，唯一参数为 `server.mjs` 的绝对路径。
2. 通过客户端的本地密钥管理功能或启动进程的环境提供 `OMNI_API_KEY`。不要在对话、命令行、共享配置或仓库填写真实密钥。本程序不保存密钥。采用独立的低额度开发者 Key，按需授权 image、video、tasks、files，余额查询还需要 account。
3. 如需限制每笔积分，在进程环境设置 `OMNI_MAX_POINTS`，例如 `5`。生成时还必须显式给出本次用户批准的 `max_cost_points`，超过本地限制将被拒绝。未设本地上限时仍校验单次预算，实际扣费以服务器为准。请保持客户端每次付费调用前确认。
4. 启动客户端，先说“只列出 OmniRouter 可用的图片模型，查 GPT Image 2 的规格和价格，不要生成”。查公开目录无需密钥。客户端须能联网访问 [OmniRouter](https://omnirouter.omniailabg.com/omni-router/docs)。

## 工具

| 工具 | 用途 |
| --- | --- |
| list_models | 按 image 或 video 列出当前公开模型 |
| get_model | 传 model 查看约束、可用模式和积分价表，单价不等于整单报价 |
| get_balance | 查看可用积分 |
| generate_image | 生成一张图，可按模型指定 image_urls、resolution、ratio |
| generate_video | 生成一条视频，支持 duration、video_mode、首尾帧和模型允许的参考资料 |
| get_generation | 按 task_id 或原 order_id 查询状态和结果 |
| list_recent_tasks | 读取最近 20 个任务的编号和状态 |
| save_result | 按 task_id 和从 0 开始的 index 保存文件到用户主目录的 OmniRouter 文件夹 |

## 一笔任务如何完成

先查价并得到用户同意。为这一次创作生成一个唯一订单号，在首次调用前保存。下方为图片工具的参数示例，示例订单号不能用于新的订单。5 积分仅为示例上限。

```json
{"model":"gpt-image-2","prompt":"海边小镇，日落，窗内亮起暖灯","ratio":"1:1","resolution":"1K","max_cost_points":5,"order_id":"example-image-001"}
```

视频可选 `doubao-video-2.0`，先用 get_model 查询，再设置 `video_mode` 为 `text_to_video`、`duration` 为 5、`resolution` 为 `720P`、`ratio` 为 `16:9`。视频参考资料请用当前账户上传的 HTTPS 地址。仅支持工具列出的字段，不支持所有厂商特有参数。

拿到 task_id 后只查 get_generation。成功后读取 result 和 asset_ids，必要时调用 save_result。仅下载任务返回的本站受保护媒体地址，不跟随重定向，不允许自选路径，单个文件上限 256 MiB。密钥、授权链接和生成文件请自行保管。

如遇超时、断网或 outcome_unknown，只查原单和控制台。程序在 ~/.omnirouter/mcp-orders 下按密钥隔离记录订单摘要和任务编号，无原始密钥、提示词或参考素材。同一订单重复提交只查本地记录。中断客户端等待不代表撤销服务器任务，不能换订单号补发。切换密钥、清理本地记录或更换电脑前请先核对未结束的订单。

本包仅供本地使用。客户端能看到提示词、生成内容和工具返回值，请只在可信环境使用。

## 使用范围

此连接器供用户在本机连接 OmniRouter 服务。保留所有权利，未授予开源许可。
