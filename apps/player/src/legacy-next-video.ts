import { resolveLegacyNextVideoUrl, type PlayItem } from "@mvn/shared";

const STYLE_ID = "mvn-legacy-next-video-style";
const VIDEO_CLASS = "mvn-next-video";

/**
 * tokens(레거시) 스킨 iframe(동일 출처)의 NEXT 썸네일 칸에, 썸네일이 비어 있는
 * 직접 재생 영상(R2 업로드)의 mp4 를 muted loop <video> 로 겹쳐 보여줍니다.
 * 스킨 파일은 건드리지 않고, NEXT 라벨(#nname) 변화를 관찰해 따라갑니다.
 * 썸네일이 있거나 YouTube 이면 기존 이미지 동작을 그대로 둡니다.
 * 또한 다음 운동이 없어 NEXT 라벨이 비면 NEXT 카드 전체(`.panel.next`)를 숨깁니다
 * (visibility 라 헤더 그리드 자리는 유지). 다음 운동이 생기면 다시 보입니다.
 */
export function attachLegacyNextVideo(iframe: HTMLIFrameElement, playItems: readonly PlayItem[] | undefined): () => void {
  let doc: Document | null = null;
  try {
    doc = iframe.contentDocument;
  } catch {
    return () => {};
  }
  if (!doc) return () => {};
  const nname = doc.getElementById("nname");
  const nmeta = doc.getElementById("nmeta");
  const img = doc.getElementById("nimg") as HTMLImageElement | null;
  const thumb = img?.parentElement;
  if (!nname || !img || !thumb) return () => {};
  const card = (nname.closest(".panel.next") ?? nname.closest(".next")) as HTMLElement | null;

  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `.thumb .${VIDEO_CLASS}{display:block;width:192px;height:108px;object-fit:cover;background:#000}`;
    doc.head.appendChild(style);
  }
  const video = doc.createElement("video");
  video.className = VIDEO_CLASS;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("muted", "");
  video.style.display = "none";
  thumb.insertBefore(video, img.nextSibling);

  let currentUrl = "";
  const sync = () => {
    if (card) card.style.visibility = (nname.textContent ?? "").trim() ? "" : "hidden";
    const meta = nmeta?.textContent ?? "";
    const afterRest = meta ? meta.includes("휴식 후") : undefined;
    const url = resolveLegacyNextVideoUrl(playItems, nname.textContent ?? "", afterRest);
    if (!url) {
      currentUrl = "";
      video.pause();
      video.removeAttribute("src");
      video.style.display = "none";
      img.style.display = "";
      return;
    }
    if (url !== currentUrl) {
      currentUrl = url;
      video.src = url;
    }
    img.style.display = "none";
    video.style.display = "block";
    void video.play().catch(() => {});
  };
  const observer = new MutationObserver(sync);
  observer.observe(nname, { childList: true, characterData: true, subtree: true });
  if (nmeta) observer.observe(nmeta, { childList: true, characterData: true, subtree: true });
  sync();

  return () => {
    observer.disconnect();
    video.pause();
    video.removeAttribute("src");
    video.remove();
    img.style.display = "";
    if (card) card.style.visibility = "";
  };
}
