# OpenAtelier Web host

English | [中文](README.zh.md)

The source launcher sets up the channel and its private data root with `@openatelier/identity`, then starts `node --import tsx/esm packages/oa/web-host/start.ts --profile web --host 127.0.0.1 --port 0 --no-open` from the repository root with that environment. Supply the desired port in place of zero for a stable browser origin.

This package owns the installation manifest. Its Web profile loads the base, Web app and OpenAtelier deployment before user extensions and settings. The first launch replaces the temporary deployment selection even if the package manager has already removed its files. Only the bundle list changes. A reload requires all three installed layers.
