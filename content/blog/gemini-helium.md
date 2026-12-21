---
slug: gemini-helium
category: MODEL GUIDE
date: 2026-12-21
readTime: 3
accent: green
title: Gemini Helium 上线，试着把会议记录整理成待办
title_en: Turn meeting notes into action items with Gemini Helium
excerpt: 用 gemini-helium 发起一次对话，看看如何保留原文中的不确定信息，再按输入和输出 Token 估算 5 折费用。
excerpt_en: Call gemini-helium through Chat Completions, keep unknowns explicit, and estimate the cost of the request at the new half-price rate.
---

<!-- zh -->
## 先把模型接进现有客户端

Gemini Helium 是 CheapBuddy 新上线的 Gemini 文本模型。已有支持 OpenAI 兼容接口的客户端，就可以用它整理会议记录、提取工单字段或改写草稿。

在客户端填入以下两项，并使用常规组的 API Key。已有配置指向 CheapBuddy 时，切换模型即可。GPT 特价组的 Key 不适用于这个模型。

- Base URL 为 `https://api.cheapbuddy.cc/v1`
- 模型 ID 为 `gemini-helium`

## 从会议记录里提取三件事

一条会议记录里可能既有已经敲定的安排，也有还在讨论的时间。让模型把负责人、任务和截止时间分开写，并明确告诉它缺少信息时该怎么做。

先将自己的 Key 放入环境变量 `CHEAPBUDDY_API_KEY`，再在 Bash 中运行这条请求。

```bash
curl -sS https://api.cheapbuddy.cc/v1/chat/completions \
  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini-helium",
    "messages": [
      {"role": "system", "content": "每行写一项待办，按负责人、任务、截止时间排列。原文没有明确的信息一律写待确认。"},
      {"role": "user", "content": "小林周三前发新版报价。小周负责更新演示，时间还没定。客户回访考虑放到周五，尚未分工。"}
    ]
  }'
```

在返回的 `choices[0].message.content` 中检查最后一项。合格的结果会把客户回访的负责人和截止时间都标成“待确认”。“考虑放到周五”和“周五前完成”是两种不同的承诺。

## 一次对话花多少钱

Sub2API 常规组的文本模型按参考价的 5 折计费。GPT 特价组、图片和视频计费保持不变，折扣不叠加。下表是 Gemini Helium 每百万 Token 的美元价格。

| 用量 | 参考价 | 常规组 5 折价 |
| --- | ---: | ---: |
| 未缓存输入 | $1.50 | $0.75 |
| 输出 | $7.50 | $3.75 |
| 缓存读取 | $0.075 | $0.0375 |

假设一次请求有 2,000 个未缓存输入 Token 和 400 个输出 Token，输入和输出各花 $0.0015，合计 **$0.003**。这是算例。实际用量可查看响应中的 `usage`，扣费以账户用量记录为准。

[查看模型与价格](/#models) · [查看 API 文档](/api-docs)

<!-- en -->
## Connect your client

Gemini Helium is a new Gemini text model on CheapBuddy. Use it to organize notes, extract fields from support tickets, or revise a draft in a client that supports OpenAI-compatible Chat Completions.

Use a regular-group API key with the settings below. If your client already points to CheapBuddy, just change the model. GPT special pricing keys do not include Gemini Helium.

- Base URL is `https://api.cheapbuddy.cc/v1`
- Model ID is `gemini-helium`

## Extract three details from a meeting

Meeting notes often mix commitments with tentative dates. Ask for the owner, task, and deadline separately, and tell the model how to handle missing details.

Set the `CHEAPBUDDY_API_KEY` environment variable to your key and run this request in Bash.

```bash
curl -sS https://api.cheapbuddy.cc/v1/chat/completions \
  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini-helium",
    "messages": [
      {"role": "system", "content": "Write one task per line with its owner, action and deadline. Mark any unconfirmed field as TBD."},
      {"role": "user", "content": "Lin will send a revised quote by Wednesday. Jo will update the demo, date undecided. Friday is a possible day for the client follow-up. No owner yet."}
    ]
  }'
```

Check the last item in `choices[0].message.content`. A useful answer marks both the owner and deadline for the client follow-up as TBD. A possible Friday call is still an open question.

## Estimate a request

Sub2API text models in regular groups cost 50% of their reference rates. Rates for the GPT special group, images, and videos stay the same. Discounts do not stack. Gemini Helium prices below are in USD per million tokens.

| Usage | Reference | Regular group |
| --- | ---: | ---: |
| Uncached input | $1.50 | $0.75 |
| Output | $7.50 | $3.75 |
| Cache reads | $0.075 | $0.0375 |

For example, 2,000 uncached input tokens cost $0.0015 and 400 output tokens cost another $0.0015, for a total of **$0.003**. Check the response’s `usage` field for token counts and your account history for the actual charge.

[View models and pricing](/#models) · [Read the API documentation](/api-docs)
