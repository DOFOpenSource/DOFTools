# RustLibreSVIP 工程转换引擎

虚拟歌姬项目转换使用 [RustLibreSVIP v1.4.0](https://github.com/yjzxkxdn/RustLibreSVIP/releases/tag/v1.4.0) 的浏览器 WASM。对应[完整源码与 Cargo.lock](https://github.com/yjzxkxdn/RustLibreSVIP/tree/27e4c5f22b1c2e89deb88442a2d99dd53e085676)；上游 MIT 版权声明见 [RustLibreSVIP-MIT.txt](RustLibreSVIP-MIT.txt)。参考 [ustx.top 的转换页](https://ustx.top/converter.html) 选择转换引擎，没有使用其接口、网页代码或图标。

| 文件                                                                  | SHA-256                                                            |
| --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 上游 `libresvip_web.wasm.br`                                          | `cf87c95e5615230415c98cf003736504f9c958b9d8ceebb967831824210cbe49` |
| 上游原始 `libresvip_web.wasm`                                         | `6ec997d2babe384464a46126a230c2ded4eff267e037f8ad453064988e19a666` |
| 本项目 `web/src/tools/processors/vendor/libresvip-web-v1.4.0.wasm-gzip.bin` | `aa55d5f35418df73a6c0a623a22e16151408e2ec86f9024cafca773cef531e03` |

本项目解压上游 Brotli 下载并核对原始 WASM，再以 Node.js `gzipSync(bytes, { level: 9 })` 重新压缩，模块本身未修改。压缩包使用 `.bin` 后缀，避免服务器根据 `.gz` 后缀自动设置 HTTP 压缩；加载器根据收到的字节决定是否解压。Vite 将文件作为有哈希的站内资源发布，仅在处理时从同源加载；引擎无 WASM 宿主导入，不接触系统目录或网络。

上游音素数据的来源与转换见固定提交的 `scripts/gen_phoneme_data.py`。其中粤拼表源自 [python-jyutping 携带的開放粵語字典](https://github.com/imdreamrunner/python-jyutping)，数据按 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 保留授权；RustLibreSVIP 提取每字排序后的第一种读音。本项目没有修改词表。

重建引擎可在上述上游提交运行：

```sh
rustup target add wasm32-unknown-unknown
cargo build --locked --profile wasm -p libresvip-web --target wasm32-unknown-unknown
node web/build-web.mjs
```

`build-web.mjs` 会使用 PATH 中可用的 `wasm-opt -Oz`；不同工具链的机器构建不保证逐字节一致。工具箱自有桥接和界面与上游独立编写。MXL 外层 ZIP 按 [MusicXML 4.0 容器规范](https://www.w3.org/2021/06/musicxml40/tutorial/compressed-mxl-files/) 生成。

CCST 单轨 XML 结构对照 [LibSasara 的 CeVIO CS7 / AI8 样本](https://github.com/InuInu2022/LibSasara/tree/86b410282a38a7725bd02fc1b89a71d6201be8a6/test/file)，不随站点分发样本。内嵌伴奏字段和容器布局参考固定版本的 RustLibreSVIP `tsmsln` / `vpr` 插件；工具箱使用现有站内 FFmpeg 运行时转换音频，不修改 WASM 引擎。
