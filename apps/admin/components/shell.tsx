"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, clearCloudSession, clearToken, isAuthenticated } from "@/lib/api";
import {
  CLOUD_HIDDEN_NAV_NOTICE_KEY,
  isCloudDataMode,
  isNavHiddenInCloud,
  isPathHiddenInCloud,
} from "@/lib/data-mode";
import { AUDIO_CUSTOM_ENABLED } from "@mvn/shared";
import {
  Bell,
  ChevronRight,
  ChevronsUpDown,
  Clapperboard,
  LayoutGrid,
  ListVideo,
  Menu,
  Mic2,
  PanelLeftClose,
  PanelLeftOpen,
  Monitor,
  Palette,
  Search,
  Settings,
  Sparkles,
  Store,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Logo } from "@/components/logo";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes-guard";

type NavLink = {
  href: string;
  label: string;
  icon: LucideIcon;
  meta?: string;
  alert?: boolean;
};

/** 사용자 지정 오디오 기능이 꺼져 있으면 오디오 메뉴를 숨깁니다(페이지·라우트는 그대로). */
function isAudioNavHidden(href: string): boolean {
  return !AUDIO_CUSTOM_ENABLED && (href === "/audio" || href.startsWith("/audio/"));
}

type NavEntry = { label: string } | NavLink;

function nav(counts: { offline: number; stores: number; programs: number }): NavEntry[] {
  const entries: NavEntry[] = [
    { href: "/", label: "대시보드", icon: LayoutGrid },
    { label: "운영" },
    { href: "/devices", label: "TV · 기기", icon: Monitor, meta: String(counts.offline), alert: counts.offline > 0 },
    { href: "/stores", label: "지점", icon: Store, meta: String(counts.stores) },
    { label: "콘텐츠" },
    { href: "/programs", label: "프로그램", icon: ListVideo, meta: String(counts.programs) },
    { href: "/videos", label: "운동 영상", icon: Clapperboard },
    { href: "/audio", label: "오디오", icon: Mic2 },
    { href: "/skins", label: "스킨", icon: Palette },
    { href: "/skins/beta", label: "스킨 추가 (베타)", icon: Sparkles },
    { label: "설정" },
    { href: "/accounts", label: "계정 · 권한", icon: Users },
  ];
  return entries.filter((entry) => !("href" in entry) || (!isNavHiddenInCloud(entry.href) && !isAudioNavHidden(entry.href)));
}

/** 사이드바 접힘 상태 저장 키 ("1" = 접힘, "0" = 펼침). 사용자가 토글 버튼을 누를 때만 바뀝니다. */
const SIDEBAR_COLLAPSED_KEY = "mvn:sidebar-collapsed";

function tabs(offline: number): Array<NavLink & { badge?: string }> {
  return [
    { href: "/", label: "홈", icon: LayoutGrid },
    { href: "/devices", label: "TV", icon: Monitor, badge: offline ? String(offline) : undefined },
    { href: "/programs", label: "프로그램", icon: ListVideo },
    { href: "/skins", label: "스킨", icon: Palette },
    { href: "/stores", label: "더보기", icon: Menu },
  ];
}

function isLink(entry: NavEntry): entry is NavLink {
  return "href" in entry;
}

function isOn(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  if (href === "/skins") {
    return pathname === "/skins" || (pathname.startsWith("/skins/") && !pathname.startsWith("/skins/beta"));
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { confirmIfDirty } = useUnsavedChangesGuard();
  const [ready, setReady] = useState(false);
  const [name, setName] = useState("양인국");
  const [role, setRole] = useState("본사 관리자");
  const [counts, setCounts] = useState({ offline: 0, stores: 0, programs: 0 });
  const NAV = nav(counts);
  const current = NAV.find((entry) => isLink(entry) && isOn(pathname, entry.href));
  const currentLabel = current && isLink(current) ? current.label : "관리자";
  const skinCrumb = pathname === "/skins";
  // 첫 렌더는 항상 펼침(false) — 서버/정적 HTML 과 일치시켜 hydration 경고를 막고, 마운트 후 localStorage 값을 읽습니다.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarReady, setSidebarReady] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1") setSidebarCollapsed(true);
    } catch {
      /* ignore */
    }
    setSidebarReady(true);
  }, []);

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  useEffect(() => {
    if (!isAuthenticated()) {
      router.replace("/login");
      return;
    }
    if (isPathHiddenInCloud(pathname)) {
      setReady(false);
      try {
        sessionStorage.setItem(CLOUD_HIDDEN_NAV_NOTICE_KEY, "1");
      } catch {
        /* ignore */
      }
      router.replace("/");
      return;
    }
    setReady(true);
    void api<{ displayName: string | null; role: string }>("/admin/v1/me").then((me) => {
      if (me.displayName) setName(me.displayName);
      setRole(me.role === "store_admin" ? "지점 관리자" : "본사 관리자");
    });
    void Promise.all([
      api<{ summary: { offline: number } }>("/admin/v1/devices"),
      api<{ summary: { storeCount: number } }>("/admin/v1/stores"),
      api<{ items: unknown[] }>("/admin/v1/programs"),
    ]).then(([devices, stores, programs]) => {
      setCounts({ offline: devices.summary.offline, stores: stores.summary.storeCount, programs: programs.items.length });
    });
  }, [router, pathname]);

  async function logout() {
    if (!confirmIfDirty()) return;
    await api("/admin/v1/auth/logout", { method: "POST" }).catch(() => undefined);
    if (isCloudDataMode()) clearCloudSession();
    else clearToken();
    router.replace("/login");
  }

  if (!ready || isPathHiddenInCloud(pathname)) return null;

  return (
    <div className={`${sidebarCollapsed ? "app side-collapsed" : "app"}${sidebarReady ? " side-ready" : ""}`}>
      <aside className="side">
        <div className="side-brand">
          <Logo variant="icon" />
          <Logo variant="wordmark" height={15} />
          <button
            type="button"
            className="icon-btn side-toggle"
            data-testid="sidebar-toggle-btn"
            aria-label={sidebarCollapsed ? "사이드바 펼치기" : "사이드바 접기"}
            aria-expanded={!sidebarCollapsed}
            title={sidebarCollapsed ? "사이드바 펼치기" : "사이드바 접기"}
            onClick={toggleSidebar}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="i" aria-hidden /> : <PanelLeftClose className="i" aria-hidden />}
          </button>
        </div>
        <div className="store-switch">
          <div className="mark">HQ</div>
          <div className="grow">
            <b>MVM 본사</b>
            <small>전체 지점 · {counts.stores}곳</small>
          </div>
          <ChevronsUpDown className="i i-sm subtle" aria-hidden />
        </div>
        {NAV.map((entry) => {
          if (!isLink(entry)) {
            return (
              <div key={entry.label} className="nav-label">
                {entry.label}
              </div>
            );
          }
          const Icon = entry.icon;
          const on = isOn(pathname, entry.href);
          return (
            <Link
              key={entry.href}
              href={entry.href}
              className={on ? "nav-item on" : "nav-item"}
              aria-current={on ? "page" : undefined}
              title={sidebarCollapsed ? entry.label : undefined}
              aria-label={entry.label}
            >
              <Icon className="i" aria-hidden />
              <span className="nav-text">{entry.label}</span>
              {entry.meta ? <span className={entry.alert ? "meta alert" : "meta"}>{entry.meta}</span> : null}
            </Link>
          );
        })}
        <div className="side-foot">
          <div className="avatar" title={sidebarCollapsed ? `${name} · ${role}` : undefined}>{name.slice(0, 1)}</div>
          <div className="grow">
            <b>{name}</b>
            <small>{role}</small>
          </div>
          <button type="button" className="icon-btn" aria-label="로그아웃" onClick={() => void logout()}>
            <Settings className="i" aria-hidden />
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="mbar">
          <Logo variant="icon" />
          <Logo variant="wordmark" height={14} />
          <div className="row" style={{ marginLeft: "auto", gap: 4 }}>
            <button type="button" className="icon-btn" aria-label="검색">
              <Search className="i i-lg" aria-hidden />
            </button>
            <button type="button" className="icon-btn" aria-label="알림">
              <Bell className="i i-lg" aria-hidden />
            </button>
          </div>
        </header>
        <header className="topbar">
          <div className="crumbs">
            <span>MVM 본사</span>
            <ChevronRight className="i" aria-hidden />
            {skinCrumb ? <span>스킨</span> : <b>{currentLabel}</b>}
            {skinCrumb ? (
              <>
                <ChevronRight className="i" aria-hidden />
                <b>네온 아케이드</b>
              </>
            ) : null}
          </div>
          <div className="search">
            <Search className="i i-sm" aria-hidden />
            지점, TV, 프로그램 검색
            <span className="kbd">⌘K</span>
          </div>
          <button type="button" className="icon-btn" aria-label="알림">
            <Bell className="i" aria-hidden />
          </button>
        </header>
        <div className="content">{children}</div>
      </div>
      <nav className="tabbar" aria-label="모바일 메뉴">
        {tabs(counts.offline).map((tab) => {
          const Icon = tab.icon;
          const moreHrefs = ["/stores", "/videos", "/audio", "/accounts"].filter((href) => !isNavHiddenInCloud(href) && !isAudioNavHidden(href));
          const on = tab.href === "/stores" ? moreHrefs.some((href) => isOn(pathname, href)) : isOn(pathname, tab.href);
          return (
            <Link key={tab.label} href={tab.href} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
              <Icon className="i" aria-hidden />
              {tab.label}
              {tab.badge ? <span className="bd">{tab.badge}</span> : null}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
