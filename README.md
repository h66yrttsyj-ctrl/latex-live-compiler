# TeXFlow · LaTeX 实时编译器

一个**单文件、可离线运行**的 LaTeX 实时编辑器。左侧编写 `.tex` 源码，右侧即时生成 A4 版式，并提供类似 Overleaf 的 PDF 预览体验。

[在线演示](https://h66yrttsyj-ctrl.github.io/latex-live-compiler/) · [下载单文件版本](index.html)

![TeXFlow 预览](docs/preview.png)

## 特点

- **完全离线**：HTML 内联了 KaTeX、Computer Modern 字体和全部样式，无需服务器、无需联网。
- **实时编译**：停止输入约 0.3 秒后自动更新预览。
- **A4 自动分页**：页面内容按真实 A4 尺寸分页，支持页码跳转。
- **PDF 查看器式工具栏**：页码导航、缩放、适应宽度、适应页面、全屏、下载 PDF。
- **接近 LaTeX 的文档排版**：
  - Computer Modern Serif 正文与 Computer Modern Typewriter 等宽文字
  - 首行缩进、两端对齐、无段间距
  - 标准章节、摘要、目录、脚注和页码
  - `Figure 1:` / `Table 1:` 或中文 `图 1` / `表 1` 题注
  - 定理、证明、公式、表格、列表、引用、代码块
- **编辑器体验**：语法高亮、行号、快捷键、自动保存、深浅主题、示例模板。

## 快速开始

直接下载或克隆仓库，双击打开 `index.html` 即可。

也可以启动一个本地静态服务器：

```bash
python -m http.server 8000
```

然后访问 `http://localhost:8000/`。

## 项目结构

```text
.
├─ index.html                 # 构建后的单文件应用
├─ src/
│  ├─ shell.html              # 页面结构、界面样式和图标
│  ├─ app.js                  # 编辑器、LaTeX 解析、分页与预览逻辑
│  ├─ templates.html          # 内置示例文档
│  └─ build.py                # 构建脚本（内联 KaTeX 与字体）
├─ build/
│  ├─ katex/package/dist/     # KaTeX 运行时与字体
│  └─ computer-modern/        # Computer Modern 字体
└─ docs/preview.png           # 项目截图
```

## 重新构建

```bash
python src/build.py
```

脚本会读取 `build/` 下的 KaTeX 和 Computer Modern 资源，将 JavaScript、CSS 与 woff2 字体内联到一个独立的 `index.html`。需要 Python 3.10 或更高版本。

## 技术说明

这是一个面向常用文档场景的轻量 LaTeX 排版器，并非完整的 TeX Live 编译器。它支持标题、章节、摘要、目录、列表、表格、图片占位、公式、定理、引用、脚注、代码块等常见结构；数学公式由 [KaTeX](https://katex.org/) 渲染。

## 第三方资源

- [KaTeX](https://katex.org/) — MIT License
- [Computer Modern Unicode](https://github.com/stevenpetryk/computer-modern) — SIL Open Font License 1.1

相关许可证文件已包含在 `build/` 目录中。
