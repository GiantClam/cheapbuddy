---
slug: claude-5-6
category: MODEL GUIDE
date: 2026-12-22
readTime: 3
accent: orange
title: Claude Opus 5.6 和 Sonnet 5.6 已上线，怎么选、怎么接入？
title_en: Choosing and using Claude Opus 5.6 and Claude Sonnet 5.6
excerpt: 以代码审查为例，对比两款模型的常规组价格，检查 Key 权限，再用一条 Messages 请求测试连接。
excerpt_en: Compare the cost of a code review, check model access with your key, and try a short Messages request before switching clients.
---

<!-- zh -->
## 先用同一段代码比较

Claude Opus 5.6 和 Claude Sonnet 5.6 已在 CheapBuddy 上线。两款模型都已通过 Claude Code 的流式回复测试。请使用 Claude Code 2.1.290 或更高版本，运行 `claude --version` 可以查看当前版本。

如果你每天要审查很多小改动，可以先试 **Sonnet 5.6**。它的输入和输出单价都是 Opus 的一半。遇到需要跨文件追踪的故障，可以把相同的代码和测试交给 **Opus 5.6** 再看一遍，比较两份回答能否指出触发条件、给出可复现的测试。

例如，给两个模型同一段代码，并要求它们只做一件事。

> 这段重试逻辑可能重复创建订单。请给出触发问题的最短调用顺序，再写一个能复现问题的测试。如果缺少信息，请指出还需要看哪个函数。

## 一次审查要花多少

以下是常规组每百万 Token 的美元价格，已计入 5 折。示例按 10,000 个普通输入 Token 和 2,000 个输出 Token 估算，不含缓存。实际费用以所用 Key 的分组和用量记录为准。

| 模型 ID | 输入 | 输出 | 示例费用 |
| --- | ---: | ---: | ---: |
| `claude-sonnet-5-6` | $1.00 | $5.00 | $0.02 |
| `claude-opus-5-6` | $2.00 | $10.00 | $0.04 |

## 先查权限，再发一条消息

使用已获 Claude 授权的常规组 Key。把它保存在本地环境变量 `CHEAPBUDDY_API_KEY` 中。GPT 特价组不包含这两款模型。

```bash
curl -sS https://api.cheapbuddy.cc/v1/models \
  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY"
```

在返回列表里查找上表中的完整 ID。确认有权限后，先用 Sonnet 发一个简短请求。测试 Opus 时，把 `model` 改成 `claude-opus-5-6` 即可。

```bash
curl -sS https://api.cheapbuddy.cc/v1/messages \
  -H "x-api-key: $CHEAPBUDDY_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-sonnet-5-6","max_tokens":256,"messages":[{"role":"user","content":"用一句话解释幂等性。"}]}'
```

如果列表里没有这个 ID，先检查 Key 所属分组。如果请求超时或没有返回正文，请先核对用量记录，避免重复提交。排查时可提供请求时间、模型 ID 和请求编号，请勿发送密钥。

## 在客户端切换

打开[官网配置中心](/#guide)，选择常规组和客户端，清空原有勾选后再选择要用的版本。

- **Claude Code** 使用 Messages。只选这两个新模型时，Opus 和 Sonnet 角色会分别对应 5.6。全选时会保留原有默认角色。
- **WorkBuddy** 使用 Chat Completions。如果请求返回 503 或超时，可先用 Claude Code 的 Messages 接口。**OpenCode** 可选 Anthropic 原生协议或 OpenAI 兼容协议。
- **Codex** 使用 Responses。只选一个模型即可将它设为默认模型。

<!-- en -->
## Compare the same code change

Claude Opus 5.6 and Claude Sonnet 5.6 are live on CheapBuddy. Both returned complete streaming replies in our Claude Code tests. Use Claude Code 2.1.290 or later. Run `claude --version` to check your installed version.

For frequent reviews of small changes, start with **Sonnet 5.6**. Its input and output rates are half those of Opus. For a bug that spans several files, give **Opus 5.6** the same code and tests for a second review. Compare the steps each model identifies and run the proposed tests.

Try this prompt with the same code in both requests.

> This retry logic might create duplicate orders. Show the shortest sequence of calls that triggers the problem, then write a test that reproduces it. If information is missing, name the function you need to see.

## Estimate the cost of a review

These standard group prices are in USD per million tokens and include the 50% discount. The example uses 10,000 uncached input tokens and 2,000 output tokens. Actual charges depend on the key’s group and recorded usage.

| Model ID | Input | Output | Example cost |
| --- | ---: | ---: | ---: |
| `claude-sonnet-5-6` | $1.00 | $5.00 | $0.02 |
| `claude-opus-5-6` | $2.00 | $10.00 | $0.04 |

## Check access and send a message

Use a standard group key with Claude access. Store it locally in `CHEAPBUDDY_API_KEY`. The GPT special group excludes both models.

```bash
curl -sS https://api.cheapbuddy.cc/v1/models \
  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY"
```

Look for the exact IDs in the response. If Sonnet is listed, send a short message. To try Opus, change `model` to `claude-opus-5-6`.

```bash
curl -sS https://api.cheapbuddy.cc/v1/messages \
  -H "x-api-key: $CHEAPBUDDY_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-sonnet-5-6","max_tokens":256,"messages":[{"role":"user","content":"Explain idempotency in one sentence."}]}'
```

If an ID is missing, check the group assigned to the key. If a request times out or returns no text, check your usage before retrying. When reporting a problem, include the request time, model ID, and request ID. Keep your key private.

## Switch clients

Open the [configuration center](/#guide), choose the standard group and your client, clear the current selection, and select the versions you want.

- **Claude Code** uses Messages. Selecting only these two models assigns the Opus and Sonnet roles to 5.6. Selecting every model keeps the existing family defaults.
- **WorkBuddy** uses Chat Completions. If requests time out or return 503, try Claude Code with the Messages API. **OpenCode** supports native Anthropic and OpenAI-compatible requests.
- **Codex** uses Responses. Select a single model to make it the default.
