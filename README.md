<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/lh_banner_dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/lh_banner_light.png">
    <img src="docs/assets/lh_banner_light.png" alt="LearnHarness" width="640">
  </picture>
</p>

LearnHarness is a personal learning workspace for Linux. Bring a model connection, start a lesson or an assessment, and work through problems alongside the tutor. This [fork](https://github.com/NWGKGIT/learnharness) adds source-based courses, a runnable code editor, side questions, and a separate Notes library.

![A Go lesson about bounded worker pools alongside an editable solution and two passing examples](docs/assets/workspace/go-code-workspace-passing.png)

## Get started

Download the **AppImage** or **Arch package** from [GitHub Releases](https://github.com/NWGKGIT/learnharness/releases). Both target Linux x64. See [installation and updates](docs/desktop-release.md) for checksum verification and local builds.

1. Open **Settings → Providers** and connect a provider, subscription, CLI, or compatible endpoint. Choose models for the Strong, Cheap, and Vision slots.
2. Choose **Learn** for a guided lesson, **Grill** to start with an assessment, or **Practice** to work through problems.
3. For programming exercises, start Docker and configure the language under **Settings → Languages**. [Set up local runners](scripts/runners/README.md).

## Explore the workspace

| To do this | Open |
| --- | --- |
| Study a topic and track gaps across a lesson | [Learn and Grill](docs/personal-learning-harness.md#learn-and-grill) |
| Ask about a passage without adding the exchange to the tutor’s context | [Side questions](docs/personal-learning-harness.md#side-questions) |
| Run examples, inspect a failing case, or experiment in a scratch buffer | [Code workspace](docs/personal-learning-harness.md#coding-exercises) |
| Turn files and webpages into a lesson roadmap with citations | [Sources](docs/personal-learning-harness.md#sources-and-roadmaps) |
| Write, organize, and link notes by shared concepts | [Notes](docs/personal-learning-harness.md#notes) |

![Sources showing the lesson map for a course on Go services under load](docs/assets/workspace/sources-roadmap.png)

The learning graph collects propositions and reasoning chains from sessions and imports. The Notes graph connects pages in your own library. [See both workflows](docs/personal-learning-harness.md#notes) or press **?** in the app for [keyboard shortcuts](docs/keyboard.md).

## Run from source

Use Node.js 26 and npm from the repository root.

```sh
npm ci
npm run plugins:setup
npm run dev
```

Open [localhost:3000](http://localhost:3000). To run the desktop shell instead, use `npm run desktop:dev` in place of the last command. See [Development](docs/development.md) for the test commands and [Desktop builds](docs/desktop-release.md#local-linux-build) to produce both installers.

## Data and privacy

Chats, learning state, sources, notes, settings, and credentials live on your machine. Configured models, web research, and dictation services can receive content. API keys are stored in plaintext files with restricted permissions. Keep the whole profile private. [Data and privacy](docs/getting-started.md#data-privacy-and-usage)

## More resources

- [Documentation index](docs/README.md), [getting started](docs/getting-started.md), and [architecture](docs/architecture.md)
- [Plugin authoring](docs/plugin-authoring.md), [examples](examples/plugins/), and [plugin source projects](plugins/). For the offline guide and SDK, open **Settings → Community plugins → Download authoring skill**.
- [Contributing to this fork](CONTRIBUTING.md) and [security reporting](SECURITY.md).

LearnHarness is licensed under [AGPL-3.0](LICENSE). This project is based on [amosblomqvist/learnharness](https://github.com/amosblomqvist/learnharness).
