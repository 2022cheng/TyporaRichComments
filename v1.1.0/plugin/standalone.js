(() => {
  "use strict";
  if (window.__typoraRichCommentsStandalone) return;
  window.__typoraRichCommentsStandalone = true;

  // 图标与运行状态：所有 UI 图标使用内置 SVG，无网络依赖。
  const ICON = {
    check:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.4 12.3 2.4 2.4 4.8-5.2"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
    image:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.4"/><path d="m5 17 4.8-4.4 3.4 3.1 2.3-2.2 3.5 3.5"/></svg>',
    emoji:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M8.7 14.2a4.2 4.2 0 0 0 6.6 0"/><circle cx="9.3" cy="9.6" r=".9" fill="currentColor" stroke="none"/><circle cx="14.7" cy="9.6" r=".9" fill="currentColor" stroke="none"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h12M13 6.5l6 5.5-6 5.5"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m8.5 8.5-4 3.5 4 3.5M15.5 8.5l4 3.5-4 3.5"/></svg>',
  };
  const EMOJIS = ["😀", "👍", "🎉", "❤️", "👀", "✨", "🙏", "💡", "✅", "🤔"];
  const state = {
    file: "",
    threads: [],
    active: "",
    attachments: [],
    selection: null,
    fs: null,
    path: null,
  };
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const rich = (t) =>
    esc(t)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/__([^_]+)__/g, "<u>$1</u>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
      .replace(/\n/g, "<br>");
  const fmt = (t) =>
    new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(t));
  const id = () =>
    globalThis.crypto?.randomUUID?.() ||
    `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  // 显示短暂提示，不阻塞编辑。
  function notify(text, type = "info") {
    let n = document.querySelector("#trc-toast");
    if (!n) {
      n = document.createElement("div");
      n.id = "trc-toast";
      document.body.append(n);
    }
    n.textContent = text;
    n.dataset.type = type;
    n.hidden = false;
    clearTimeout(n._timer);
    n._timer = setTimeout(() => (n.hidden = true), 2200);
  }
  // 读取当前文档路径，兼容不同 Typora 暴露位置。
  function currentFile() {
    const candidates = [
      window.File?.filePath,
      window.File?.bundle?.filePath,
      window.File?.editor?.filePath,
      window.filePath,
    ];
    const hit = candidates.find(
      (x) => typeof x === "string" && /\.md(?:own)?$/i.test(x),
    );
    if (hit) return hit;
    const title = (document.title || "").replace(/\s+-\s+Typora.*$/i, "");
    return /^[A-Za-z]:[\\/]/.test(title) ? title : "";
  }
  // 集中生成评论数据目录及 JSON 文件路径。
  function storage(file) {
    const dir = state.path.join(state.path.dirname(file), ".typora-comments");
    return {
      dir,
      file: state.path.join(dir, `${state.path.basename(file)}.comments.json`),
    };
  }
  let persistedFile = "";
  // 检测用户在外部删除数据，避免内存旧评论再次写回。
  function resetMissingData() {
    if (!state.file || persistedFile !== state.file || !state.fs) return false;
    if (state.fs.existsSync(storage(state.file).file)) return false;
    persistedFile = "";
    state.threads = [];
    closeCard();
    notify("评论数据文件已被移除，已清除内存中的旧评论。");
    return true;
  }
  // 切换文档时加载评论；未发送的空讨论不属于持久数据。
  async function load() {
    resetMissingData();
    const file = currentFile();
    if (file === state.file) return;
    state.file = file;
    state.threads = [];
    closeCard();
    if (file && state.fs) {
      try {
        const raw = await state.fs.promises.readFile(
          storage(file).file,
          "utf8",
        );
        const data = JSON.parse(raw);
        state.threads = (data.threads || []).filter((t) => t.messages?.length);
      } catch (e) {
        if (e.code !== "ENOENT") console.error("[RichComments]", e);
      }
    }
    persistedFile = file && state.fs.existsSync(storage(file).file) ? file : "";
    paint();
  }
  let saveQueue = Promise.resolve();
  // 串行保存快照，原图独立落盘后再替换 JSON。
  function save() {
    if (!state.file || !state.fs)
      return Promise.reject(new Error("当前文档尚未保存。"));
    if (resetMissingData())
      return Promise.reject(
        new Error("评论数据已在外部删除，请重新添加评论。"),
      );
    const file = state.file,
      s = storage(file),
      threads = JSON.parse(
        JSON.stringify(state.threads.filter((t) => t.messages?.length)),
      );
    const task = saveQueue
      .catch(() => {})
      .then(async () => {
        await state.fs.promises.mkdir(s.dir, { recursive: true });
        for (const thread of threads)
          for (const message of thread.messages || []) {
            message.images = await Promise.all(
              (message.images || []).map(async (source) => {
                if (!source.startsWith("data:image/")) return source;
                const match =
                  /^data:image\/([a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(source);
                if (!match) throw new Error("无法保存图片格式。");
                const req = window.reqnode || window.require,
                  bytes = req("buffer").Buffer.from(match[2], "base64");
                const hash = req("crypto")
                  .createHash("sha256")
                  .update(bytes)
                  .digest("hex");
                const ext =
                  { jpeg: "jpg", "svg+xml": "svg" }[match[1]] ||
                  match[1].replace(/[^a-z0-9]/gi, "");
                const relative = `comment_picture/${hash}.${ext}`,
                  folder = state.path.join(s.dir, "comment_picture");
                await state.fs.promises.mkdir(folder, { recursive: true });
                await state.fs.promises.writeFile(
                  state.path.join(s.dir, relative),
                  bytes,
                );
                return relative;
              }),
            );
          }
        const payload = JSON.stringify(
          { version: 3, document: file, threads },
          null,
          2,
        );
        const temporary = s.file + ".tmp";
        await state.fs.promises.writeFile(temporary, payload, "utf8");
        await state.fs.promises.rename(temporary, s.file);
        if (state.file === file) persistedFile = file;
        if (state.file === file) {
          for (const saved of threads) {
            const live = state.threads.find((t) => t.id === saved.id);
            if (live)
              for (const message of saved.messages || []) {
                const original = live.messages.find((m) => m.id === message.id);
                if (original) original.images = message.images;
              }
          }
        }
        paint();
      });
    saveQueue = task;
    return task.catch((error) => {
      notify("评论保存失败：" + error.message, "error");
      throw error;
    });
  }
  // 保存正文选区及跨段文本，供右键菜单和定位使用。
  function capture() {
    const s = getSelection(),
      w = write();
    if (!s || !s.rangeCount || s.isCollapsed || !w) return null;
    const r = s.getRangeAt(0);
    if (!w.contains(r.startContainer) || !w.contains(r.endContainer))
      return null;
    const quote = s.toString().trim();
    if (!quote) return null;
    const start =
        r.startContainer.nodeType === 3
          ? r.startContainer.parentElement
          : r.startContainer,
      block = start.closest("[cid]");
    return {
      quote,
      cid: block?.getAttribute("cid") || "",
      anchorText: r.cloneContents().textContent,
    };
  }
  // 将受限的相对图片引用转换成本地文件 URL。
  function imageUrl(source) {
    if (source.startsWith("data:image/")) return source;
    if (!/^comment_picture\/[a-z0-9]+\.[a-z0-9]+$/i.test(source)) return "";
    const req = window.reqnode || window.require;
    return req("url").pathToFileURL(
      state.path.join(storage(state.file).dir, source),
    ).href;
  }
  // 取得 Typora 正文容器。
  function write() {
    return document.querySelector("#write");
  }
  // 优先使用段落标识，失效后按引用文本回退定位。
  function blockFor(t) {
    const w = write();
    if (!w) return null;
    return (
      (t.cid ? w.querySelector(`[cid="${CSS.escape(t.cid)}"]`) : null) ||
      [...w.querySelectorAll("[cid]")].find((x) =>
        x.textContent.includes(t.quote),
      )
    );
  }
  // 创建临时讨论；首次发送前不写入磁盘。
  async function addComment() {
    await load();
    const s = state.selection || capture();
    state.selection = null;
    if (!s) return notify("请先选择要评论的正文。", "warn");
    if (!state.file) return notify("请先保存当前 Markdown 文档。", "warn");
    const t = {
      id: id(),
      quote: s.quote,
      cid: s.cid,
      anchorText: s.anchorText,
      createdAt: Date.now(),
      resolved: false,
      resolvedBy: "",
      messages: [],
    };
    state.threads = state.threads.filter((thread) => thread.messages.length);
    state.threads.push(t);
    openCard(t.id);
  }

  // 挂载插件界面并注册输入、鼠标、快捷键和窗口事件。
  function mount() {
    for (const type of [
      "mouseover",
      "mouseenter",
      "pointerover",
      "mousemove",
    ]) {
      document.addEventListener(
        type,
        (event) => {
          if (event.target.closest("[data-trc-add],[data-trc-export]")) {
            document
              .querySelectorAll(".ext-context-menu")
              .forEach((menu) => menu.classList.remove("show"));
            document
              .querySelectorAll(
                "#context-menu .active,.ext-context-menu .active",
              )
              .forEach((item) => item.classList.remove("active"));
            event.stopImmediatePropagation();
          }
        },
        true,
      );
    }
    document.addEventListener(
      "click",
      (event) => {
        const entry = event.target.closest("[data-trc-add],[data-trc-export]");
        if (!entry) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        try {
          window.File?.editor?.contextMenu?.hide?.();
        } catch {}
        if (entry.hasAttribute("data-trc-export"))
          exportInteractiveHtml().catch((e) =>
            notify("导出失败：" + e.message, "error"),
          );
        else addComment().catch((e) => notify(e.message, "error"));
      },
      true,
    );
    const root = document.createElement("div");
    root.id = "typora-rich-comments";
    root.innerHTML =
      '<div class="trc-markers"></div><div class="trc-pop" hidden></div><input class="trc-file" type="file" accept="image/*" multiple hidden><div class="trc-lightbox" hidden><button class="trc-lb-close" aria-label="关闭">' +
      ICON.close +
      '</button><img alt="评论图片"></div>';
    document.body.append(root);
    root.addEventListener("mousedown", (e) => {
      if (e.target.closest('[data-act="format"]')) e.preventDefault();
    });
    root.addEventListener("compositionend", (e) => {
      if (e.target.classList.contains("trc-input")) {
        renderInlineMarkdown(e.target);
        updateSend();
      }
    });
    root.addEventListener("click", onClick);
    root.addEventListener("input", (e) => {
      if (e.target.classList.contains("trc-input")) {
        if (!e.isComposing) renderInlineMarkdown(e.target);
        resize(e.target);
        updateSend();
      }
    });
    root.addEventListener("paste", (e) => {
      if (!e.target.closest(".trc-input")) return;
      const clipboard = e.clipboardData,
        files = [...(clipboard?.files || [])].filter((f) =>
          f.type.startsWith("image/"),
        );
      if (!files.length)
        for (const item of [...(clipboard?.items || [])]) {
          if (item.kind === "file" && item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) files.push(file);
          }
        }
      if (files.length) {
        e.preventDefault();
        e.stopPropagation();
        addFiles(files);
        return;
      }
      const html = clipboard?.getData("text/html");
      if (html) {
        const template = document.createElement("template");
        template.innerHTML = html;
        const embedded = [...template.content.querySelectorAll("img")]
          .map((img) => img.getAttribute("src"))
          .filter((src) => src?.startsWith("data:image/"));
        if (embedded.length) {
          e.preventDefault();
          for (const url of embedded.slice(0, 8 - state.attachments.length))
            state.attachments.push({ name: "粘贴图片", url });
          refreshAttachments();
        }
      }
    });
    root.addEventListener("dragover", (e) => {
      if (e.target.closest(".trc-cbox")) e.preventDefault();
    });
    root.addEventListener("drop", (e) => {
      if (e.target.closest(".trc-cbox")) {
        e.preventDefault();
        addFiles(e.dataTransfer?.files || []);
      }
    });
    root.addEventListener("keydown", (e) => {
      const editor = e.target.closest(".trc-input");
      if (!editor || e.isComposing) return;
      const selection = getSelection(),
        node = selection?.anchorNode,
        code = (node?.nodeType === 3 ? node.parentElement : node)?.closest?.(
          "code",
        );
      if (
        code &&
        selection.isCollapsed &&
        (e.key === "ArrowRight" || e.key === "Enter")
      ) {
        const range = selection.getRangeAt(0).cloneRange();
        range.selectNodeContents(code);
        range.setEnd(selection.anchorNode, selection.anchorOffset);
        if (
          e.key === "Enter" ||
          range.toString().length === code.textContent.length
        ) {
          e.preventDefault();
          exitCode(code);
          if (e.key === "Enter") document.execCommand("insertLineBreak");
          updateSend();
          return;
        }
      }
      if (!e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase(),
        format = !e.shiftKey
          ? { b: "bold", i: "italic", u: "underline" }[key]
          : key === "c"
            ? "code"
            : null;
      if (format) {
        e.preventDefault();
        e.stopPropagation();
        formatInput(format);
      } else if (key === "enter") {
        e.preventDefault();
        e.stopPropagation();
        send();
      }
    });
    root.querySelector(".trc-file").addEventListener("change", async (e) => {
      await addFiles(e.target.files);
      e.target.value = "";
    });
    root
      .querySelector(".trc-lb-close")
      .addEventListener(
        "click",
        () => (root.querySelector(".trc-lightbox").hidden = true),
      );
    root.querySelector(".trc-lightbox").addEventListener("click", (e) => {
      if (e.target.classList.contains("trc-lightbox"))
        e.currentTarget.hidden = true;
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const lb = document.querySelector(".trc-lightbox");
        if (lb && !lb.hidden) lb.hidden = true;
        else closeCard();
      }
      if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        addComment().catch(console.error);
      }
      if (
        e.ctrlKey &&
        e.shiftKey &&
        e.key.toLowerCase() === "i" &&
        state.active &&
        document.querySelector(".trc-input")
      ) {
        e.preventDefault();
        document.querySelector(".trc-file").click();
      }
    });
    document.addEventListener(
      "contextmenu",
      (e) => {
        if (!e.target.closest("#write")) return;
        state.selection = capture();
        addContextItem();
      },
      true,
    );
    document.addEventListener(
      "pointerdown",
      (e) => {
        const emoji = document.querySelector(".trc-emoji-pop");
        if (
          emoji &&
          !emoji.hidden &&
          !e.target.closest('.trc-emoji-pop,[data-act="emoji"]')
        )
          emoji.hidden = true;
        if (
          !state.active ||
          e.target.closest(".trc-card,.trc-marker,.trc-lightbox,#context-menu")
        )
          return;
        closeCard();
      },
      true,
    );
    addEventListener("resize", () => requestAnimationFrame(paint));
    document.addEventListener(
      "scroll",
      () => requestAnimationFrame(paint),
      true,
    );
  }
  // 向正文右键菜单添加插件入口。
  function addContextItem() {
    const menu = document.querySelector("#context-menu");
    if (!menu) return;

    // 与原生菜单共用文字起始位置，同时保留独立元素以隔离子菜单事件。
    const nativeItem = menu.querySelector(":scope > li.has-extra-menu > a");
    if (nativeItem) {
      const linkStyle = getComputedStyle(nativeItem);
      const itemStyle = getComputedStyle(nativeItem.parentElement);
      const textInset =
        (parseFloat(linkStyle.paddingLeft) || 0) +
        (parseFloat(itemStyle.paddingLeft) || 0);

      menu.style.setProperty("--trc-menu-text-inset", `${textInset}px`);
    }

    let item = menu.querySelector("[data-trc-add]");
    if (!item) {
      item = document.createElement("div");
      item.setAttribute("role", "menuitem");
      item.dataset.trcAdd = "1";
      item.dataset.key = "trc-add-comment";
      item.innerHTML = '<a role="menuitem">添加评论</a>';
      item.addEventListener("click", () => {
        try {
          window.File?.editor?.contextMenu?.hide?.();
        } catch {}
        addComment();
      });
      menu.append(item);
    }
    item.classList.toggle("disabled", !state.selection);
    if (!menu.querySelector("[data-trc-export]")) {
      const entry = document.createElement("div");
      entry.setAttribute("role", "menuitem");
      entry.dataset.trcExport = "html";
      entry.dataset.key = "trc-export-html";
      entry.innerHTML = '<a role="menuitem">导出交互式评论 HTML</a>';
      entry.addEventListener("click", () => {
        try {
          window.File?.editor?.contextMenu?.hide?.();
        } catch {}
        exportInteractiveHtml().catch((e) =>
          notify("导出失败：" + e.message, "error"),
        );
      });
      menu.append(entry);
    }
  }
  // 复用 Typora 原生 HTML 导出，再附加只读评论数据和交互。
  async function exportInteractiveHtml() {
    await load();
    if (!state.file || !write()) throw new Error("请先保存当前文档");
    const req = window.reqnode || window.require,
      file = state.file,
      nativeHtml = await window.File.editor.export.exportToHTML({}),
      nativeDoc = new DOMParser().parseFromString(nativeHtml, "text/html"),
      body = nativeDoc.querySelector("#write") || nativeDoc.body,
      threads = JSON.parse(JSON.stringify(state.threads));
    body
      .querySelectorAll(
        "script,style,button,input,textarea,.md-fences-adv-panel",
      )
      .forEach((n) => n.remove());
    for (const el of [body, ...body.querySelectorAll("*")])
      for (const attr of [...el.attributes])
        if (attr.name.startsWith("on") || attr.name === "contenteditable")
          el.removeAttribute(attr.name);
    async function embed(source, comment = false) {
      if (source.startsWith("data:image/")) return source;
      if (/^https?:/i.test(source))
        throw new Error("正文包含网络图片，请先保存到本地再导出");
      const path = comment
        ? state.path.join(storage(file).dir, source)
        : source.startsWith("file:")
          ? req("url").fileURLToPath(source)
          : state.path.resolve(
              state.path.dirname(file),
              decodeURIComponent(source),
            );
      const bytes = await state.fs.promises.readFile(path),
        ext = state.path.extname(path).slice(1).toLowerCase();
      return `data:image/${{ jpg: "jpeg", svg: "svg+xml" }[ext] || ext};base64,${bytes.toString("base64")}`;
    }
    for (const img of body.querySelectorAll("img")) {
      const source = img.getAttribute("src") || img.getAttribute("data-src");
      if (source) img.src = await embed(source);
      img.removeAttribute("srcset");
    }
    for (const t of threads)
      for (const m of t.messages || [])
        m.images = await Promise.all(
          (m.images || []).map((src) => embed(src, true)),
        );
    for (const thread of threads)
      for (const message of thread.messages || [])
        message.html = sanitize(message.html || rich(message.text || ""));
    const title = state.path.basename(file),
      payload = JSON.stringify(threads).replace(/</g, "\\u003c");
    const runtime = String(function () {
      const threads = JSON.parse(
          document.getElementById("comments-data").textContent,
        ),
        doc = document.getElementById("write") || document.body,
        layer = document.getElementById("markers"),
        panel = document.getElementById("panel"),
        lightbox = document.getElementById("lightbox");
      const escape = (s) =>
        String(s || "").replace(
          /[&<>"']/g,
          (c) =>
            ({
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&#39;",
            })[c],
        );
      function anchor(t) {
        const nodes = [],
          walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
        let n,
          text = "";
        while ((n = walker.nextNode())) {
          nodes.push({ node: n, at: text.length });
          text += n.textContent;
        }
        const needle = t.anchorText || t.quote;
        let start = text.indexOf(needle),
          end;
        if (start >= 0) end = start + needle.length;
        else {
          const positions = [];
          let compact = "";
          for (let i = 0; i < text.length; i++)
            if (!/\s/.test(text[i])) {
              positions.push(i);
              compact += text[i];
            }
          const q = needle.replace(/\s/g, "");
          const i = q ? compact.indexOf(q) : -1;
          if (i < 0) return null;
          start = positions[i];
          end = positions[i + q.length - 1] + 1;
        }
        const a = nodes.find((x) => x.at + x.node.length > start),
          b = nodes.find((x) => x.at + x.node.length >= end);
        if (!a || !b) return null;
        const r = document.createRange();
        r.setStart(a.node, start - a.at);
        r.setEnd(b.node, end - b.at);
        return r;
      }
      function open(t) {
        panel.hidden = false;
        panel.innerHTML =
          '<button class="close" aria-label="关闭">×</button><blockquote>' +
          escape(t.quote) +
          "</blockquote><small>" +
          (t.resolved ? "已解决" : "未解决") +
          " · " +
          t.messages.length +
          " 条评论</small>" +
          t.messages
            .map(
              (m) =>
                "<article><header><b>我</b> <small>" +
                escape(new Date(m.time).toLocaleString()) +
                "</small></header><div>" +
                m.html +
                "</div>" +
                m.images
                  .map((src) => '<img src="' + src + '" alt="评论图片">')
                  .join("") +
                "</article>",
            )
            .join("");
        panel.querySelector(".close").onclick = () => (panel.hidden = true);
        panel.querySelectorAll("img").forEach(
          (img) =>
            (img.onclick = () => {
              lightbox.querySelector("img").src = img.src;
              lightbox.hidden = false;
            }),
        );
      }
      // 绘制正文高亮和独立头像，并避让重叠标记。
      function paint() {
        layer.innerHTML = "";
        const ranges = [],
          resolvedRanges = [],
          occupied = [];
        threads.forEach((t) => {
          const r = anchor(t);
          if (!r) return;
          (t.resolved ? resolvedRanges : ranges).push(r);
          const box = r.getBoundingClientRect();
          let y = box.top + scrollY + 12;
          while (occupied.some((v) => Math.abs(v - y) < 38)) y += 38;
          occupied.push(y);
          const b = document.createElement("button");
          b.className = "marker" + (t.resolved ? " resolved" : "");
          b.style.top = y + "px";
          b.title = t.quote;
          b.innerHTML = "我<span>" + t.messages.length + "</span>";
          b.onclick = () => open(t);
          layer.append(b);
        });
        if (window.Highlight && CSS.highlights) {
          CSS.highlights.set("comments", new Highlight(...ranges));
          CSS.highlights.set(
            "comments-resolved",
            new Highlight(...resolvedRanges),
          );
        }
      }
      document.addEventListener("pointerdown", (e) => {
        if (!e.target.closest("#panel,.marker,#lightbox")) panel.hidden = true;
      });
      lightbox.onclick = () => (lightbox.hidden = true);
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          if (!lightbox.hidden) lightbox.hidden = true;
          else panel.hidden = true;
        }
      });
      addEventListener("resize", paint);
      doc
        .querySelectorAll("img")
        .forEach((img) => img.addEventListener("load", paint));
      paint();
    });
    const overlayHtml =
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      esc(title) +
      '</title><style>body{margin:0;background:#fafafa;color:#252830;font:16px/1.8 "Segoe UI","Microsoft YaHei",sans-serif}#document{max-width:850px;margin:40px auto;padding:24px 70px 60px 24px}img{max-width:100%}pre{white-space:pre-wrap;background:#f0f2f5;padding:14px}code{background:#e7ecf4;padding:2px 4px;border-radius:4px}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}::highlight(comments){background:#f9df97}.marker{position:absolute;right:24px;width:30px;height:30px;border:2px solid white;border-radius:50%;background:#7d8da6;color:white;cursor:pointer}.marker span{position:absolute;right:-5px;bottom:-5px;background:#438fc7;border-radius:10px;padding:0 4px;font-size:10px}#panel{position:fixed;right:66px;top:24px;width:360px;max-width:calc(100vw - 90px);max-height:calc(100vh - 48px);overflow:auto;background:white;border:1px solid #e2e6ec;border-radius:18px;box-shadow:0 16px 48px #0003;padding:20px;box-sizing:border-box;z-index:10}blockquote{margin:0 24px 12px 0;border-left:3px solid #9ac5ec;padding-left:12px;color:#747b85;font-size:13px}small{color:#83909c;font-size:11px}article{border-top:1px solid #eee;margin-top:16px;padding-top:16px}article img{display:block;border-radius:8px;margin-top:12px;cursor:zoom-in}.close{float:right;border:0;background:none;font-size:22px;cursor:pointer}#lightbox{position:fixed;inset:0;background:#000d;z-index:20;display:flex;align-items:center;justify-content:center;cursor:zoom-out}#lightbox img{max-width:94vw;max-height:94vh;object-fit:contain}[hidden]{display:none!important}@media(prefers-color-scheme:dark){body{background:#191c21;color:#e5e8ed}#panel{background:#242830;border-color:#3a4049}pre,code{background:#303741}td,th{border-color:#444}article{border-color:#444}}</style></head><body>' +
      body.outerHTML +
      '<div id="markers"></div><aside id="panel" hidden></aside><div id="lightbox" hidden><img alt="评论图片"></div><script id="comments-data" type="application/json">' +
      payload +
      "</script><script>(" +
      runtime +
      ")();</script></body></html>";
    const overlayDoc = new DOMParser().parseFromString(
      overlayHtml,
      "text/html",
    );
    const styles = overlayDoc.querySelector("style").textContent;
    const commentStyle = nativeDoc.createElement("style");
    commentStyle.textContent =
      "::highlight(comments){background:#f9df97}::highlight(comments-resolved){background:rgba(120,128,140,.18)}.marker.resolved{background:#728878}" +
      styles
        .slice(styles.indexOf(".marker"))
        .split("@media")[0]
        .replace(
          /(^|})(blockquote|small|article|article img|\.close)(?=\{)/g,
          "$1#panel $2",
        )
        .replace("[hidden]{", "[data-trc-overlay][hidden]{");
    commentStyle.textContent +=
      '#panel{font:13px/1.85 "Segoe UI","Microsoft YaHei",sans-serif;color:#303640}#panel article{position:static;display:block;margin:16px 0 0;padding:16px 0 0}#panel article header{position:static!important;display:flex;align-items:center;gap:8px;width:auto;height:auto;padding:0;margin:0 0 7px;background:transparent;line-height:1.5}#panel article>div{font:inherit;letter-spacing:normal;white-space:pre-wrap;overflow-wrap:anywhere}#panel p,#panel article>div>div{margin:0;padding:0;line-height:inherit}#panel strong,#panel b{font-weight:600}#panel em,#panel i{font-style:italic}#panel code{display:inline;position:static;font:normal .95em/1.85 Consolas,monospace;letter-spacing:normal;margin:0 2px;padding:1px 4px;border:1px solid #a7bfd7;border-radius:5px;background:#e2edf8;color:#303640}';
    nativeDoc.head.append(commentStyle);
    for (const element of [...overlayDoc.body.children].filter(
      (el) =>
        el.id === "markers" ||
        el.id === "panel" ||
        el.id === "lightbox" ||
        el.tagName === "SCRIPT",
    )) {
      element.setAttribute("data-trc-overlay", "");
      nativeDoc.body.append(nativeDoc.importNode(element, true));
    }
    const html = "<!doctype html>\n" + nativeDoc.documentElement.outerHTML;
    const url = URL.createObjectURL(
        new Blob([html], { type: "text/html;charset=utf-8" }),
      ),
      link = document.createElement("a");
    link.href = url;
    link.download = title.replace(/\.[^.]+$/, "") + "-交互评论.html";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    notify("已生成交互评论 HTML");
  }
  // 在正文文本节点间恢复跨行或跨段批注范围。
  function quoteRange(t) {
    const candidate = blockFor(t),
      needle = t.anchorText || t.quote;
    const block = candidate?.textContent.includes(needle) ? candidate : write();
    if (!block || !needle) return null;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT),
      nodes = [];
    let text = "",
      node;
    while ((node = walker.nextNode())) {
      nodes.push({ node, start: text.length });
      text += node.textContent;
    }
    let start = text.indexOf(needle),
      end;
    if (start >= 0) end = start + needle.length;
    else {
      const positions = [];
      let compact = "";
      for (let i = 0; i < text.length; i++)
        if (!/\s/.test(text[i])) {
          positions.push(i);
          compact += text[i];
        }
      const search = needle.replace(/\s/g, "");
      const at = search ? compact.indexOf(search) : -1;
      if (at < 0) return null;
      start = positions[at];
      end = positions[at + search.length - 1] + 1;
    }
    const first = nodes.find((x) => x.start + x.node.length > start),
      last = nodes.find((x) => x.start + x.node.length >= end);
    if (!first || !last) return null;
    const range = document.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return range;
  }
  // 绘制正文高亮和独立头像，并避让重叠标记。
  function paint() {
    const root = document.querySelector("#typora-rich-comments"),
      layer = root?.querySelector(".trc-markers"),
      w = write();
    if (!root || !layer || !w) return;
    layer.innerHTML = "";
    const open = [],
      done = [],
      markers = [];
    state.threads.forEach((t) => {
      if (!t.messages.length) return;
      const b = blockFor(t),
        range = quoteRange(t);
      if (!b || !range) return;
      (t.resolved ? done : open).push(range);
      const br = range.getBoundingClientRect(),
        wr = w.getBoundingClientRect();
      if (br.bottom < 0 || br.top > innerHeight) return;
      const m = document.createElement("button");
      m.className = `trc-marker ${t.resolved ? "resolved" : ""} ${t.id === state.active ? "active" : ""}`;
      m.dataset.id = t.id;
      m.title = t.quote;
      const targetTop = br.top + Math.min(br.height, 28) / 2;
      markers.push({
        element: m,
        y: targetTop,
        x: Math.min(innerWidth - 40, wr.right + 14),
      });
      m.style.right = "auto";
      m.setAttribute("aria-label", `打开评论：${t.quote}`);
      m.innerHTML = `<b>我</b><i>${t.messages.length}</i>`;
      layer.append(m);
    });
    markers.sort((a, b) => a.y - b.y);
    const occupied = [];
    for (const marker of markers) {
      let y = Math.max(22, Math.min(innerHeight - 24, marker.y)),
        x = marker.x;
      while (
        occupied.some((p) => Math.abs(p.y - y) < 38 && Math.abs(p.x - x) < 38)
      ) {
        y += 38;
        if (y > innerHeight - 24) {
          y = 22;
          x -= 38;
        }
      }
      occupied.push({ x, y });
      marker.element.style.top = `${y}px`;
      marker.element.style.left = `${Math.max(4, x)}px`;
    }
    if (globalThis.Highlight && CSS.highlights) {
      CSS.highlights.set("trc-open", new Highlight(...open));
      CSS.highlights.set("trc-done", new Highlight(...done));
    }
    layout();
  }
  // 将评论浮窗约束在当前窗口可见范围内。
  function layout() {
    if (!state.active) return;
    const pop = document.querySelector(".trc-pop"),
      t = state.threads.find((x) => x.id === state.active),
      b = t && blockFor(t);
    if (!pop || pop.hidden || !b) return;
    const br = b.getBoundingClientRect(),
      h = Math.min(pop.offsetHeight || 600, innerHeight - 32);
    pop.style.top = `${Math.max(16, Math.min(br.top - 28, innerHeight - h - 16))}px`;
  }
  // 关闭浮窗并丢弃未发送的空讨论和附件。
  function closeCard() {
    state.threads = state.threads.filter((t) => t.messages.length);
    state.active = "";
    state.attachments = [];
    const p = document.querySelector(".trc-pop");
    if (p) p.hidden = true;
    paint();
  }
  // 打开指定讨论并聚焦输入区域。
  function openCard(threadId) {
    state.threads = state.threads.filter(
      (t) => t.id === threadId || t.messages.length,
    );
    state.active = threadId;
    state.attachments = [];
    const p = document.querySelector(".trc-pop"),
      t = state.threads.find((x) => x.id === threadId);
    p.hidden = false;
    p.innerHTML = card(t);
    paint();
    requestAnimationFrame(() => {
      layout();
      p.querySelector(".trc-input")?.focus();
    });
  }
  // 构建单条回复，富文本经过白名单清理。
  function message(m, i) {
    return `<article class="trc-message"><div class="trc-avatar">${esc(m.initial || "我")}</div><div class="trc-msg-main"><div class="trc-msg-head"><b>${esc(m.name || "我")}</b><span>作者</span><time>${fmt(m.time)}</time></div>${m.text ? `<div class="trc-msg-text">${m.html ? sanitize(m.html) : rich(m.text)}</div>` : ""}${m.images?.length ? `<div class="trc-gallery ${m.images.length === 1 ? "one" : ""}">${m.images.map((x, j) => `<img src="${esc(imageUrl(x))}" data-act="view" data-msg="${i}" data-img="${j}" alt="评论图片">`).join("")}</div>` : ""}<button class="trc-reply" data-act="reply">回复</button><button class="trc-reply trc-delete" data-act="delete-message" data-message="${i}" title="删除这条评论">删除</button></div></article>`;
  }
  // 构建讨论卡片；已解决讨论不显示回复编辑器。
  function card(t) {
    const messages =
      t.messages.map(message).join("") ||
      '<div class="trc-empty">还没有回复，写下第一条评论。</div>';
    const composer = t.resolved
      ? `<div class="trc-resolved">${ICON.check}<span>已由 <b>${esc(t.resolvedBy || "我")}</b> 标记为已解决</span><button data-act="resolve">重新打开</button></div>`
      : `<div class="trc-composer"><div class="trc-cbox"><div class="trc-input" contenteditable="true" role="textbox" aria-multiline="true" data-placeholder="回复…（支持 Markdown）"></div><div class="trc-attach-slot"></div><div class="trc-tools"><button class="trc-tool" data-act="format" data-format="bold" title="加粗（Ctrl+B）" aria-label="加粗（Ctrl+B）"><b>B</b></button><button class="trc-tool" data-act="format" data-format="italic" title="斜体（Ctrl+I）" aria-label="斜体（Ctrl+I）"><i>I</i></button><button class="trc-tool" data-act="format" data-format="underline" title="下划线（Ctrl+U）" aria-label="下划线（Ctrl+U）"><u>U</u></button><i class="trc-sep"></i><button class="trc-tool" data-act="format" data-format="code" title="行内代码（Ctrl+Shift+C）" aria-label="行内代码（Ctrl+Shift+C）">${ICON.code}</button><button class="trc-tool" data-act="attach">${ICON.image}</button><button class="trc-tool" data-act="emoji">${ICON.emoji}</button><i class="trc-spacer"></i><small>Ctrl ↵</small><button class="trc-send" data-act="send" disabled>发送 ${ICON.send}</button></div></div><div class="trc-emoji-pop" hidden>${EMOJIS.map((x) => `<button data-act="put-emoji" data-emoji="${x}">${x}</button>`).join("")}</div></div>`;
    return `<aside class="trc-card"><div class="trc-card-head"><button class="trc-quote" data-act="locate"><p>“${esc(t.quote)}”</p></button><div><button class="trc-icon" data-act="resolve">${ICON.check}</button><button class="trc-icon" data-act="close">${ICON.close}</button></div></div><div class="trc-meta"><span class="${t.resolved ? "done" : "open"}">${t.resolved ? "已解决" : "未解决"}</span><span>${t.messages.length} 条评论</span><i>·</i><span>${fmt(t.createdAt)}</span></div><section class="trc-body">${messages}</section>${composer}</aside>`;
  }
  // 统一分发卡片按钮动作。
  async function onClick(e) {
    const marker = e.target.closest(".trc-marker");
    if (marker) return openCard(marker.dataset.id);
    const a = e.target.closest("[data-act]");
    if (!a) return;
    const t = state.threads.find((x) => x.id === state.active),
      input = document.querySelector(".trc-input"),
      act = a.dataset.act;
    if (act === "delete-message")
      return deleteMessage(t, Number(a.dataset.message));
    if (act === "close") return closeCard();
    if (act === "locate") return locate(t);
    if (act === "resolve") {
      if (!t.messages.length) return closeCard();
      t.resolved = !t.resolved;
      t.resolvedBy = "我";
      await save();
      return openCard(t.id);
    }
    if (act === "attach") return document.querySelector(".trc-file").click();
    if (act === "send") return send();
    if (act === "emoji") {
      const p = document.querySelector(".trc-emoji-pop");
      p.hidden = !p.hidden;
      return;
    }
    if (act === "put-emoji") {
      input.focus();
      document.execCommand("insertText", false, a.dataset.emoji);
      document.querySelector(".trc-emoji-pop").hidden = true;
      updateSend();
      return;
    }
    if (act === "reply") return input?.focus();
    if (act === "remove") {
      state.attachments.splice(+a.dataset.index, 1);
      return refreshAttachments();
    }
    if (act === "view")
      return lightbox(t.messages[+a.dataset.msg].images[+a.dataset.img]);
    if (act === "format") return formatInput(a.dataset.format);
  }
  // 仅保留允许的行内格式标签，移除元素属性。
  function sanitize(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    for (const el of [...template.content.querySelectorAll("*")]) {
      if (
        !["B", "STRONG", "I", "EM", "U", "CODE", "BR", "DIV", "P"].includes(
          el.tagName,
        )
      ) {
        el.replaceWith(...el.childNodes);
        continue;
      }
      for (const a of [...el.attributes]) el.removeAttribute(a.name);
    }
    return template.innerHTML;
  }
  let editorRange = null;
  document.addEventListener("selectionchange", () => {
    const el = document.querySelector(".trc-input"),
      s = getSelection();
    if (el && s.rangeCount && el.contains(s.anchorNode))
      editorRange = s.getRangeAt(0).cloneRange();
  });
  // 恢复编辑选区，应用格式或退出已有代码。
  function formatInput(kind) {
    const el = document.querySelector(".trc-input");
    if (!el) return;
    const selection = getSelection(),
      remembered =
        selection.rangeCount && el.contains(selection.anchorNode)
          ? selection.getRangeAt(0).cloneRange()
          : editorRange;
    el.focus();
    if (remembered && el.contains(remembered.startContainer)) {
      selection.removeAllRanges();
      selection.addRange(remembered);
    }
    if (kind !== "code") {
      document.execCommand(kind);
      updateSend();
      return;
    }
    if (!selection.rangeCount || !el.contains(selection.anchorNode)) return;
    const range = selection.getRangeAt(0),
      node = range.startContainer,
      parent = node.nodeType === 3 ? node.parentElement : node;
    let active = parent.closest("code");
    if (!active && range.collapsed) {
      const preceding =
        node.nodeType === 3 && range.startOffset <= 1
          ? node.previousSibling
          : node.nodeType === 1
            ? node.childNodes[range.startOffset - 1]
            : null;
      if (preceding?.nodeName === "CODE") active = preceding;
    }
    if (active) {
      exitCode(active);
      updateSend();
      return;
    }
    if (!range.collapsed) {
      const codes = [...el.querySelectorAll("code")].filter((c) =>
        range.intersectsNode(c),
      );
      if (codes.length) {
        codes.forEach((c) => c.replaceWith(...c.childNodes));
        updateSend();
        return;
      }
    }
    const code = document.createElement("code"),
      fragment = range.extractContents();
    code.textContent = fragment.textContent || "代码";
    range.insertNode(code);
    exitCode(code);
    updateSend();
  }
  // 在代码元素外建立普通文本光标落点。
  function exitCode(code) {
    const outer = code.closest(".trc-input");
    if (!outer) return;
    while (code.parentElement?.tagName === "CODE") code = code.parentElement;
    const spacer = document.createElement("span");
    spacer.dataset.trcPlain = "true";
    spacer.textContent = "\u200b";
    code.after(spacer);
    const range = document.createRange();
    range.setStart(spacer.firstChild, 1);
    range.collapse(true);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    editorRange = range.cloneRange();
  }
  // 在输入位置将闭合的 Markdown 标记转换为行内格式。
  function renderInlineMarkdown(el) {
    const selection = getSelection();
    if (
      !selection.rangeCount ||
      !selection.isCollapsed ||
      !el.contains(selection.anchorNode) ||
      selection.anchorNode.nodeType !== 3
    )
      return;
    const node = selection.anchorNode,
      offset = selection.anchorOffset,
      before = node.textContent.slice(0, offset);
    const match = /(\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|`([^`]+)`)$/.exec(
      before,
    );
    if (!match || node.parentElement.closest("code")) return;
    const tag = match[2] ? "strong" : match[3] ? "u" : match[4] ? "em" : "code",
      text = match[2] || match[3] || match[4] || match[5],
      range = document.createRange();
    range.setStart(node, match.index);
    range.setEnd(node, offset);
    range.deleteContents();
    const formatted = document.createElement(tag);
    formatted.textContent = text;
    range.insertNode(formatted);
    const spacer = document.createTextNode("\u200b");
    formatted.after(spacer);
    range.setStart(spacer, 1);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  // 限制评论编辑区域高度，超出后内部滚动。
  function resize(el) {
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 124) + "px";
  }
  // 根据文本与附件更新发送按钮状态。
  function updateSend() {
    const b = document.querySelector(".trc-send"),
      input = document.querySelector(".trc-input");
    if (b)
      b.disabled = !(
        input?.textContent.replace(/\u200b/g, "").trim() ||
        state.attachments.length
      );
  }
  // 更新待发送图片缩略图和移除入口。
  function refreshAttachments() {
    const slot = document.querySelector(".trc-attach-slot");
    if (slot)
      slot.innerHTML = state.attachments.length
        ? `<div class="trc-attach-strip">${state.attachments.map((x, i) => `<div><img src="${x.url}" alt="${esc(x.name)}"><button data-act="remove" data-index="${i}">×</button></div>`).join("")}</div>`
        : "";
    updateSend();
  }
  // 读取待发送原图，每次回复最多八张。
  async function addFiles(list) {
    for (const f of [...list]
      .filter((x) => x.type.startsWith("image/"))
      .slice(0, 8 - state.attachments.length)) {
      try {
        state.attachments.push({
          name: f.name,
          url: await readOriginalImage(f),
        });
      } catch (e) {
        notify(e.message, "error");
      }
    }
    refreshAttachments();
  }
  // 直接读取原始图片字节，不缩放、不转码。
  function readOriginalImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("无法读取图片。"));
      reader.readAsDataURL(file);
    });
  }
  // 确认删除后保存，失败时恢复内存中的回复。
  async function deleteMessage(thread, index) {
    if (
      sending ||
      !thread ||
      !Number.isInteger(index) ||
      !thread.messages[index]
    )
      return;
    const last = thread.messages.length === 1;
    if (
      !confirm(
        last
          ? "删除这条评论？这是最后一条回复，整条讨论及正文标记也会移除。"
          : "确定删除这条评论？删除后无法撤销。",
      )
    )
      return;
    const previous = [...thread.messages],
      position = state.threads.indexOf(thread);
    thread.messages.splice(index, 1);
    if (!thread.messages.length)
      state.threads = state.threads.filter((t) => t !== thread);
    sending = true;
    try {
      await save();
      if (last) closeCard();
      else openCard(thread.id);
      notify("评论已删除");
    } catch (error) {
      thread.messages = previous;
      if (!state.threads.includes(thread))
        state.threads.splice(position, 0, thread);
      paint();
      console.error("[RichComments] delete failed", error);
    } finally {
      sending = false;
    }
  }
  let sending = false;
  // 提交一条回复，保存成功后才清空附件。
  async function send() {
    if (sending) return;
    const t = state.threads.find((x) => x.id === state.active),
      i = document.querySelector(".trc-input"),
      text = i?.innerText.replace(/\u200b/g, "").trim();
    if (!t || (!text && !state.attachments.length)) return;
    const message = {
      id: id(),
      name: "我",
      initial: "我",
      time: Date.now(),
      text,
      html: sanitize(i.innerHTML),
      images: state.attachments.map((x) => x.url),
    };
    sending = true;
    t.messages.push(message);
    try {
      await save();
      state.attachments = [];
      openCard(t.id);
    } catch (error) {
      t.messages = t.messages.filter((m) => m.id !== message.id);
      console.error("[RichComments] send failed", error);
    } finally {
      sending = false;
      updateSend();
    }
  }
  // 滚动到引用位置并短暂强调。
  function locate(t) {
    const b = blockFor(t);
    if (!b) return notify("未找到原批注位置。", "warn");
    b.scrollIntoView({ behavior: "smooth", block: "center" });
    b.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 700 });
  }
  function lightbox(src) {
    const lb = document.querySelector(".trc-lightbox");
    lb.querySelector("img").src = imageUrl(src);
    lb.hidden = false;
  }
  // 定期同步文档切换、外部数据删除和标记布局。
  function watch() {
    setInterval(() => {
      if (currentFile() !== state.file) load().catch(console.error);
      else if (!sending) {
        resetMissingData();
        paint();
      }
    }, 1200);
  }
  // 等待正文就绪，再初始化 Typora 本地文件接口。
  function boot(attempt = 0) {
    if ((!window.File || !write()) && attempt < 100) {
      setTimeout(() => boot(attempt + 1), 100);
      return;
    }
    try {
      const req = window.reqnode || window.require || globalThis.require;
      state.fs = req("fs");
      state.path = req("path");
    } catch (e) {
      console.error("[RichComments] Node API unavailable", e);
      return notify("评论插件无法访问本地文件系统。", "error");
    }
    mount();
    load().catch(console.error);
    watch();
  }
  document.readyState === "loading"
    ? document.addEventListener("DOMContentLoaded", boot, { once: true })
    : boot();
})();
