# Local exercise runtimes

Start Docker and open **Settings → Languages**. Under **Programming Languages**, choose **Install** or **Build** for a missing runtime, or **Pin image** for an image already on your machine. Choose **Verify** to test it. The [code workspace guide](../../docs/personal-learning-harness.md) shows the settings and editor.

The runner executes learner code inside containers using image IDs pinned in `$LH_DATA_DIR/runners.json` (or `data/runners.json` in development). To prepare all five languages manually, set `LH_DATA_DIR` to the active profile’s data directory first. The default Linux desktop path is `$HOME/.config/LearnHarness/data`.

```sh
docker pull eclipse-temurin:21-jdk-jammy
docker pull python:3.14-slim
docker pull node:26-bookworm-slim
docker build -t learnharness-go:1.27 -f scripts/runners/go.Dockerfile scripts/runners
docker build -t learnharness-typescript:5.6.3 -f scripts/runners/typescript.Dockerfile scripts/runners
node scripts/setup-runners.mjs
```

Go's standard-library cache is prepared during image construction so each exercise can compile within the 30-second limit. Compilation and execution use separate restricted containers sharing only the unique exercise directory. The runtime deadline is 10 seconds, output is bounded to 1 MiB, networking is disabled, and the runner cleans up its named containers and temporary files. An in-container deadline also survives interruption of the application server.

Run the real Docker smoke tests after setup:

```sh
LH_RUN_DOCKER_TESTS=1 npm test -- tests/exercise-runner.test.ts
```

A successful process exit is not a mastery grade. Running and submitting an answer are separate actions. Tutor-authored exercises include visible examples and hidden cases. The reference solution is executed against the cases before the exercise is made available; submission reveals the hidden cases and later attempts are marked assisted.
