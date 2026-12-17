import { sanitizeHtmlSkinContent } from "./sanitize";
import { HTML_SKIN_NEXT_HAS_VIDEO_TOKEN } from "./tokens";

export type HtmlSkinSrcdocMediaOrigins = {
  imgSrc: string;
  mediaSrc: string;
  fontSrc: string;
};

const RUNTIME_SCRIPT = `
(function () {
  var TOKEN_RE = /\\{\\{([^{}]+)\\}\\}/g;
  var ALLOWED_ATTRS = { src: 1, alt: 1, width: 1, height: 1, class: 1, id: 1, style: 1, "data-mvn-video": 1, "data-mvn-next-video": 1, "data-mvn-next-card": 1, "data-mvn-token": 1, "data-mvn-slot-label": 1 };
  var ATTR_TPL_PREFIX = "data-mvn-attr-tpl-";
  var tokens = {};
  var tokensLive = false;

  function esc(s) {
    if (s == null) return "";
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function tokenText(key) {
    var v = tokens[key];
    return v == null ? "" : String(v);
  }

  function fillAttrTemplate(tpl) {
    return tpl.replace(TOKEN_RE, function (_, key) {
      return esc(tokens[String(key).trim()]);
    });
  }

  function bindTextNode(node) {
    var t = node.textContent || "";
    if (t.indexOf("{{") === -1) return;
    var parent = node.parentNode;
    if (!parent) return;
    var parts = [];
    var last = 0;
    var m;
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(t))) {
      if (m.index > last) parts.push({ kind: "text", value: t.slice(last, m.index) });
      parts.push({ kind: "token", key: String(m[1]).trim() });
      last = m.index + m[0].length;
    }
    if (last < t.length) parts.push({ kind: "text", value: t.slice(last) });
    if (!parts.some(function (p) { return p.kind === "token"; })) return;
    var frag = document.createDocumentFragment();
    parts.forEach(function (part) {
      if (part.kind === "text") {
        frag.appendChild(document.createTextNode(part.value));
        return;
      }
      var span = document.createElement("span");
      span.setAttribute("data-mvn-token", part.key);
      span.textContent = tokenText(part.key);
      frag.appendChild(span);
    });
    parent.replaceChild(frag, node);
  }

  function applyTokens(root) {
    if (!tokensLive) {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
      var textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      textNodes.forEach(bindTextNode);
      root.querySelectorAll("*").forEach(function (el) {
        Array.prototype.slice.call(el.attributes || []).forEach(function (attr) {
          if (!ALLOWED_ATTRS[attr.name] && attr.name.indexOf(ATTR_TPL_PREFIX) !== 0) {
            el.removeAttribute(attr.name);
            return;
          }
          if (attr.value && attr.value.indexOf("{{") !== -1) {
            el.setAttribute(ATTR_TPL_PREFIX + attr.name, attr.value);
            el.setAttribute(attr.name, fillAttrTemplate(attr.value));
          }
        });
      });
      tokensLive = true;
      return;
    }
    root.querySelectorAll("[data-mvn-token]").forEach(function (el) {
      var key = el.getAttribute("data-mvn-token");
      if (!key) return;
      el.textContent = tokenText(key.trim());
    });
    root.querySelectorAll("*").forEach(function (el) {
      Array.prototype.slice.call(el.attributes || []).forEach(function (attr) {
        if (attr.name.indexOf(ATTR_TPL_PREFIX) !== 0) return;
        var realName = attr.name.slice(ATTR_TPL_PREFIX.length);
        el.setAttribute(realName, fillAttrTemplate(attr.value));
      });
    });
  }

  /** NEXT 카드: [data-mvn-next-card] 가 있으면 그것, 없으면 슬롯에서 위로 올라가며 NEXT 전용 형제만 있는 가장 큰 조상 */
  function hasForeignContent(el) {
    if (el.matches && el.matches("[data-mvn-video]")) return true;
    if (el.querySelector("[data-mvn-video]")) return true;
    var spans = el.querySelectorAll("[data-mvn-token]");
    for (var i = 0; i < spans.length; i += 1) {
      var key = String(spans[i].getAttribute("data-mvn-token") || "").trim();
      if (key.indexOf("next.") !== 0) return true;
    }
    return false;
  }

  function findNextCard(root, slot) {
    var explicit = slot.closest("[data-mvn-next-card]");
    if (explicit && explicit !== root && root.contains(explicit)) return explicit;
    var card = slot;
    while (card.parentElement && card.parentElement !== root && card.parentElement.parentElement !== root) {
      var parentEl = card.parentElement;
      if (parentEl.querySelector("[data-mvn-video]")) break;
      var blocked = false;
      for (var i = 0; i < parentEl.children.length; i += 1) {
        var sib = parentEl.children[i];
        if (sib !== card && hasForeignContent(sib)) { blocked = true; break; }
      }
      if (blocked) break;
      card = parentEl;
    }
    return card;
  }

  /** 다음 운동 영상이 없으면 NEXT 카드를 숨깁니다(자리는 유지해 레이아웃이 밀리지 않게 visibility). */
  function applyNextCardVisibility(root) {
    var slot = root.querySelector("[data-mvn-next-video]");
    if (!slot) return;
    if (!slot.__mvnNextCard) slot.__mvnNextCard = findNextCard(root, slot);
    slot.__mvnNextCard.style.visibility = tokens["${HTML_SKIN_NEXT_HAS_VIDEO_TOKEN}"] === false ? "hidden" : "";
  }

  /** 슬롯 번호: 슬롯이 1개면 0, 2개 이상이면 속성값 숫자(data-mvn-video="1") 또는 문서 순서 (shared scanHtmlSkinSlotTags 와 같은 규칙) */
  function reportVideoSlots() {
    [["[data-mvn-video]", "data-mvn-video"], ["[data-mvn-next-video]", "data-mvn-next-video"]].forEach(function (pair) {
      var els = document.querySelectorAll(pair[0]);
      if (!els.length) return;
      var seen = {};
      for (var i = 0; i < els.length; i += 1) {
        var el = els[i];
        var raw = String(el.getAttribute(pair[1]) || "").trim();
        var index = els.length === 1 ? 0 : /^[0-9]+$/.test(raw) ? Number(raw) : i;
        if (seen[index]) continue;
        seen[index] = 1;
        var r = el.getBoundingClientRect();
        var clipPath = "";
        var borderRadius = "";
        try {
          var cs = window.getComputedStyle(el);
          clipPath = cs.clipPath || cs.webkitClipPath || "";
          if (clipPath === "none") clipPath = "";
          borderRadius = cs.borderRadius || "";
        } catch (e) {}
        parent.postMessage({
          type: "mvn:html-skin-slot",
          slot: pair[1] === "data-mvn-next-video" ? "next" : "main",
          index: index,
          rect: { left: r.left, top: r.top, width: r.width, height: r.height },
          clipPath: clipPath,
          borderRadius: borderRadius
        }, "*");
      }
    });
  }

  window.addEventListener("message", function (ev) {
    var data = ev.data;
    if (!data || data.type !== "mvn:html-skin-tokens") return;
    tokens = data.tokens || {};
    var mount = document.getElementById("mvn-screen");
    if (!mount) return;
    applyTokens(mount);
    applyNextCardVisibility(mount);
    requestAnimationFrame(function () {
      reportVideoSlots();
    });
  });
})();
`.trim();

export function newHtmlSkinNonce(): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let out = "";
  for (let i = 0; i < 24; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

/** iframe srcdoc 본문 (sandbox allow-scripts, CSP nonce) */
export function buildHtmlSkinSrcdoc(
  rawHtml: string,
  rawCss: string,
  origins: HtmlSkinSrcdocMediaOrigins,
  nonce?: string,
): string {
  const n = nonce ?? newHtmlSkinNonce();
  const { html, css } = sanitizeHtmlSkinContent(rawHtml, rawCss);
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${n}'`,
    "style-src 'unsafe-inline'",
    `img-src ${origins.imgSrc} data:`,
    `font-src ${origins.fontSrc} data:`,
    `media-src ${origins.mediaSrc} data:`,
  ].join("; ");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent}
#mvn-screen{position:relative;width:1920px;height:1080px;transform-origin:top left}
${css}
</style></head><body><div id="mvn-screen">${html}</div><script nonce="${n}">${RUNTIME_SCRIPT}</script></body></html>`;
}