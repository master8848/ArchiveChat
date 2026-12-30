# Changelog

## 1.0.0 (2026-12-30)


### Features

* add Claude Code and Codex adapters, settings search, accent picker ([52a5645](https://github.com/master8848/ArchiveChat/commit/52a564597a88fe3c8e780430ec5cdd51d4536649))
* add Jcode session adapter and import support ([d8e967c](https://github.com/master8848/ArchiveChat/commit/d8e967ca6b98c0b043dd3518971761e5102cc81c))
* add multi-vendor adapter architecture with Pi and Antigravity support ([118084d](https://github.com/master8848/ArchiveChat/commit/118084d2ea739178b14a6d69eb3ee1bfc500b84c))
* evict OpenCode v2 and Antigravity chats, add import time basis ([d61cdda](https://github.com/master8848/ArchiveChat/commit/d61cdda774f6e2043337f159145c0b9dbaf7ca04))
* **library:** add streaming imports, permanent edits, search and prune backend ([e3377f2](https://github.com/master8848/ArchiveChat/commit/e3377f20c26a15761d967c19ab8f75e2ab35c170))
* **library:** evaluate smart lists on the server ([120dabd](https://github.com/master8848/ArchiveChat/commit/120dabd9527586b843a8fe9c100238ec89157d35))
* **library:** persist saved lists and smart lists ([0c57e63](https://github.com/master8848/ArchiveChat/commit/0c57e63bcef6e692280337941a33d9cf116f8a3d))
* **library:** support renaming and recoloring tags ([7f23d67](https://github.com/master8848/ArchiveChat/commit/7f23d67f28b13b0cf0297c66417ad3726c01d555))
* nested projects, folder management, and sidebar/search folder UX ([f05053b](https://github.com/master8848/ArchiveChat/commit/f05053b5431393922faa7b8ca2477dc6804d7609))
* run heavy library mutations in background jobs ([7b46aec](https://github.com/master8848/ArchiveChat/commit/7b46aecee217bd062e532326eac5ce317881bad3))
* **server:** add SPA fallback for client-side routes ([e5c8b16](https://github.com/master8848/ArchiveChat/commit/e5c8b16c11a8c3391bfd8d1bd14a33b6f9c4950f))
* stream archive import/export and clean up Library sessions in place ([af8000f](https://github.com/master8848/ArchiveChat/commit/af8000f4c435f9c88467f83fd180b9a34733ee5b))
* **ui:** default to library source, folder source list, selectable vendor import ([16af8bf](https://github.com/master8848/ArchiveChat/commit/16af8bf355343351bf4a7ba559897f21ae4ba64e))
* **ui:** integrate shadcn tooling and modern frontend libraries ([96a41ac](https://github.com/master8848/ArchiveChat/commit/96a41aca151dc183e61e0d8f2fe132e31f6894e8))
* **ui:** migrate chat viewer to shadcn chat components ([3c77341](https://github.com/master8848/ArchiveChat/commit/3c773418716dd39416e5e14d2b5992b06b093da8))
* **ui:** migrate frontend to React ChatVault design with TanStack Query ([35efa5a](https://github.com/master8848/ArchiveChat/commit/35efa5a4115514f7cf15151487b06b763c5dce8b))
* **ui:** migrate sidebar to shadcn Sidebar primitives ([c7202cd](https://github.com/master8848/ArchiveChat/commit/c7202cd6981b614c55a5397287dc97591b6cab35))
* **ui:** persist saved lists and smart lists through library API ([f2a5266](https://github.com/master8848/ArchiveChat/commit/f2a52661ab4720dc7e83570bfb17c307f8a94d32))
* **ui:** show only library source in sidebar and default to library on load ([8e4d3cd](https://github.com/master8848/ArchiveChat/commit/8e4d3cd1e53006cdaf13f49b254b8ad031f0b006))
* **ui:** simplify vendor import chat selection and vendor grid ([d6ed8b6](https://github.com/master8848/ArchiveChat/commit/d6ed8b60fc8744ece7a5f30b24eec38a0643cc02))
* **ui:** wire library search, import history, storage size, deletes and prune ([d2b4637](https://github.com/master8848/ArchiveChat/commit/d2b46370aa38682ebe9fbf04feb68be820da6195))


### Bug Fixes

* npm pkg fix bin path ([7ad3205](https://github.com/master8848/ArchiveChat/commit/7ad3205db826d4efc2bb9f46612c7a39828ea224))
* **ui:** center and widen chat transcript column ([6240ac6](https://github.com/master8848/ArchiveChat/commit/6240ac66ea8e29632e60f0829cf49538e5239182))
* **ui:** compact centered scroll markers ([d069138](https://github.com/master8848/ArchiveChat/commit/d0691389b15d3221516f5cadbbc567e9e4ac3bde))
* **ui:** group consecutive activity messages ([16fd506](https://github.com/master8848/ArchiveChat/commit/16fd5064075a499dd65d845f336958fbb16dc5fa))
* **ui:** make path alias config compatible with TypeScript 7 ([0b69170](https://github.com/master8848/ArchiveChat/commit/0b6917002a9d7b4d48eeb855c21bd14b52ebfacb))
* **ui:** only show user messages in scroll markers ([14f3e20](https://github.com/master8848/ArchiveChat/commit/14f3e20a08a4bbc62638176d8616638da5fbe3e8))
* **ui:** show message actions only on message hover ([343a1b2](https://github.com/master8848/ArchiveChat/commit/343a1b25f10cc0bc5e5b26b560bde5577c567d86))
* update npm scope to [@virmont](https://github.com/virmont) ([cc62604](https://github.com/master8848/ArchiveChat/commit/cc62604206e6feba3d171dc39c315ffeccefd3fa))
* use .js bin wrapper for npm compat ([6371d85](https://github.com/master8848/ArchiveChat/commit/6371d85d9952f97d54124cf38a24030dee662447))
