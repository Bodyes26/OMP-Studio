# Third-Party Notices and Licenses

This project incorporates vector brand marks derived from Lobe Icons (https://github.com/lobehub/lobe-icons), used under the MIT License:

```
The MIT License (MIT)

Copyright (c) 2024 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## three.js

3D previews use three.js (https://threejs.org), Copyright © 2010-2026 three.js authors, under the MIT License.

## Trademarks
All brand icons, trademarks, and registered trademarks belong to their respective owners:
- Anthropic and Claude are trademarks of Anthropic, PBC.
- OpenAI and Codex are trademarks of OpenAI, Inc.
- Google, Google Cloud, Gemini, and Antigravity are trademarks of Google LLC.
- Ollama is a trademark of Ollama, Inc.
- OpenRouter is a trademark of OpenRouter, Inc.
- Mistral AI is a trademark of Mistral AI.
- Groq is a trademark of Groq, Inc.
- DeepSeek is a trademark of DeepSeek, Inc.
- GitHub and GitHub Copilot are trademarks of GitHub, Inc.
- Microsoft and Azure are trademarks of Microsoft Corporation.
- Meta is a trademark of Meta Platforms, Inc.
- Alibaba and Qwen are trademarks of Alibaba Group.
- MiniMax is a trademark of MiniMax, Inc.
- Perplexity is a trademark of Perplexity AI, Inc.
- Together AI is a trademark of Together Computer, Inc.
- xAI is a trademark of xAI Corp.
- Cloudflare is a trademark of Cloudflare, Inc.
- Cerebras is a trademark of Cerebras Systems, Inc.
- Cohere is a trademark of Cohere, Inc.
- Fireworks AI is a trademark of Fireworks AI.
- GitLab is a trademark of GitLab, Inc.
- Hugging Face is a trademark of Hugging Face, Inc.
- Kiro is a trademark of Amazon.com, Inc. or its affiliates; the bundled `static/provider-logos/kiro.svg` is the Lobe Icons mark.
- StepFun is a trademark of its respective owner; the bundled `static/provider-logos/stepfun.svg` is the Lobe Icons mark.

## Locally bundled provider marks

The following assets in `static/provider-logos/` are obtained from the providers'
official websites or brand repositories and are used only to identify their services.
They remain the property of their respective owners; this application's MIT license
does not relicense these marks or imply endorsement.

| Asset | Official source |
| --- | --- |
| OpenCode (Go and Zen) | https://opencode.ai/favicon.svg |
| Tavily | https://tavily.com/icon.svg |
| Devin / Cognition | https://devin.ai/favicon.svg |
| Z.ai / Zhipu AI | https://z-cdn.chatglm.cn/z-ai/static/logo.svg |
| OpenRouter | https://mintcdn.com/openrouter-d02e98a0/n3IgkjAMQY8SgOLX/assets/favicon-v2.svg (linked by https://openrouter.ai/docs) |
| llama.cpp | https://github.com/ggml-org/llama.brand — `icon/icon-light.svg` |
| LM Studio | https://lmstudio.ai/assets/marketing/brand/download/logos/lm-studio-icon-color.svg |
| Command Code | https://commandcode.ai/logos/command-code-light.svg |
| TokenRouter | https://www.tokenrouter.io/favicon.svg |
| xKiro (distinct from Kiro) | https://xkiro.com/images/logo/logo-xt-green.svg |

Technical adaptations: unused metadata removed; Command Code's mark is cropped
from its wordmark; monochrome marks use the interface text color through CSS masks.
Brand shapes are not redrawn.

The llama.cpp mark is from **ggml-org/llama.brand**, licensed under
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), without warranties.
Its [brand usage permission](https://github.com/ggml-org/llama.brand/blob/master/BRAND-USAGE.md)
additionally permits redistribution, including commercial software distributions,
for identifying Llama.app and Llama.cpp, with technical adaptations including
rescaling and monochrome rendering. Attribution is provided here as requested.

## OpenPaper core (Studio Design)

`vendor/openpaper-core/` is an unmodified copy of `packages/core/` from
[OpenPaper](https://github.com/arshit09/OpenPaper) (commit and date in
`vendor/openpaper-core/UPSTREAM.md`), licensed under the MIT License,
Copyright (c) 2026 OpenPaper contributors. The full license text is in
`vendor/openpaper-core/LICENSE`. `src/lib/design/folder.ts` is adapted from
OpenPaper's `packages/server/src/vcs/folder.ts` and the Studio Design tools in
`extensions/studio-design.ts` follow the names, parameters and result shapes of
OpenPaper's `packages/server/src/tools/` (same license).

`vendor/openpaper-core/src/shaders/presets.generated.ts` contains preset values
from Paper Shaders (`@paper-design/shaders-react` 0.0.81), licensed under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). Its NOTICE file reads:

```
Paper Shaders
Copyright 2026 Paper

Powered by Paper Shaders:
https://shaders.paper.design
```

The starting point Studio Design gives the agent when a project has no style of
its own (`extensions/design/guide.ts`) takes the neutral theme values from
[shadcn/ui](https://github.com/shadcn-ui/ui) (MIT) and is informed by Vercel's
[Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) (MIT)
and Anthropic's [frontend-design skill](https://github.com/anthropics/skills)
(Apache License 2.0); their texts are not included.

OpenPaper's core depends on these packages, installed from npm:

- `htmlparser2` 12.0.0, `dom-serializer` 3.1.1 — MIT, Copyright (c) Felix Böhm
- `domhandler` 6.0.1, `css-select` 7.0.0, `css-what` 8.0.0 — BSD-2-Clause, Copyright (c) Felix Böhm
- `culori` 4.0.2 — MIT, Copyright (c) Dan Burzo
- `fflate` 0.8.3, `fzstd` 0.1.1 — MIT, Copyright (c) Arjun Barrett
- `kiwi-schema` 0.5.0 — MIT, Copyright (c) Evan Wallace

Studio is not affiliated with OpenPaper, Paper (Lost Coast Labs, Inc.) or Figma, Inc.
