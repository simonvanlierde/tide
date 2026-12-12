import { CircleAlert } from "lucide-react";
import { lazy, type MouseEvent, Suspense, startTransition, useEffect, useRef, useState } from "react";
import { calendarDayId, forgetUnloggedCycleHistoryDates, getCycleHistoryDate } from "../features/calendar/navigation";
import { useAppState, useIsReadOnly, useLocale, useStorageError, useT } from "../state/provider";
import { useToday } from "../state/useToday";
import { AppIcon } from "../ui/icons";
import { APP_TITLE, legalPage, legalPageTitle } from "../ui/legalPages";
import { shouldHandleAppNavigation } from "../ui/links";
import { formatShortDate } from "../utils/date";
import { appScreens, getAppScreen } from "./navigation";
import { UpdateNotice } from "./UpdateNotice";

function readRoute() {
  return { pathname: window.location.pathname, cycleHistoryDate: getCycleHistoryDate() };
}

function useRoute() {
  const [route, setRoute] = useState(() => {
    const initialRoute = readRoute();
    if (legalPage(initialRoute.pathname) || appScreens.some((screen) => screen.path === initialRoute.pathname)) {
      return initialRoute;
    }
    // Today answers any other path, so the address and the active tab say so too.
    window.history.replaceState(null, "", "/");
    return readRoute();
  });

  useEffect(() => {
    function handlePopState() {
      setRoute(readRoute());
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  function navigate(nextPath: string) {
    if (nextPath === window.location.pathname) {
      return;
    }

    window.history.pushState(null, "", nextPath);
    startTransition(() => {
      setRoute(readRoute());
    });
  }

  return { ...route, navigate };
}

interface TabBarProps {
  pathname: string;
  activePath: string;
  onNavigate: (nextPath: string) => void;
}

function TabBar({ pathname, activePath, onNavigate }: TabBarProps) {
  const t = useT();

  function handleClick(event: MouseEvent<HTMLAnchorElement>, nextPath: string) {
    if (!shouldHandleAppNavigation(event)) {
      return;
    }

    event.preventDefault();
    onNavigate(nextPath);
  }

  return (
    <nav aria-label={t("app.primaryNav")} className="tab-bar">
      {appScreens.map((screen) => (
        <a
          key={screen.path}
          href={screen.path}
          // A legal page sits under Settings: the tab is current, but not the page.
          aria-current={screen.path === pathname ? "page" : screen.path === activePath ? "true" : undefined}
          className={screen.path === activePath ? "tab-item is-active" : "tab-item"}
          onClick={(event) => handleClick(event, screen.path)}
        >
          <span aria-hidden="true">
            <AppIcon icon={screen.icon} className="tab-item__glyph" />
          </span>
          <span className="tab-item__label">{t(screen.labelKey)}</span>
        </a>
      ))}
    </nav>
  );
}

const LegalPage = lazy(() => import("./LegalPage"));

export function App() {
  const { pathname, cycleHistoryDate: linkedCycle, navigate } = useRoute();
  const legal = legalPage(pathname);
  // The legal pages open from Settings > About, so Settings stays the active tab.
  const activeScreen = getAppScreen(legal ? "/settings" : pathname);
  const t = useT();
  const locale = useLocale();
  const today = useToday();
  const { intensityByDay } = useAppState();
  const linkedFlow = linkedCycle ? intensityByDay[linkedCycle] : undefined;
  const cycleHistoryDate =
    linkedCycle && linkedCycle <= today && linkedFlow !== undefined && linkedFlow !== "spotting"
      ? linkedCycle
      : undefined;
  const mainRef = useRef<HTMLElement>(null);
  const previousRoute = useRef({ pathname, linkedCycle });
  const readOnly = useIsReadOnly();
  const storageError = useStorageError();

  // The route owns the tab title, not the lazy legal page: that may never mount when the
  // person leaves before its chunk loads, and a page opened by URL starts with its own title.
  const title = legal ? legalPageTitle(legal.title) : APP_TITLE;
  useEffect(() => {
    document.title = title;
  }, [title]);

  useEffect(() => forgetUnloggedCycleHistoryDates(intensityByDay), [intensityByDay]);

  // Move focus to the new screen's content so assistive tech announces the
  // change instead of staying on the now-stale tab, or to the element a
  // #fragment names or the calendar day reached from Cycle history.
  useEffect(() => {
    const previous = previousRoute.current;
    previousRoute.current = { pathname, linkedCycle };
    if (pathname === previous.pathname && linkedCycle === previous.linkedCycle) return;
    if (pathname === "/" && cycleHistoryDate) return; // The restored dialog focuses the history link.
    const targetId =
      pathname === "/calendar" && cycleHistoryDate ? calendarDayId(cycleHistoryDate) : window.location.hash.slice(1);
    const target = targetId ? document.getElementById(targetId) : null;
    if (target) {
      target.focus();
    } else {
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [pathname, linkedCycle, cycleHistoryDate]);

  return (
    <div className="app-shell">
      {/* biome-ignore lint/a11y/useValidAnchor: the skip link keeps its fragment target for native navigation. */}
      <a
        href="#main"
        className="skip-link"
        onClick={(event) => {
          if (!shouldHandleAppNavigation(event) || !mainRef.current) return;
          event.preventDefault();
          mainRef.current.focus();
        }}
      >
        {t("app.skipToContent")}
      </a>
      <header className="app-header">
        <span className="app-wordmark">tide</span>
        <span className="app-header__title">
          {t(legal ? legal.labelKey : activeScreen.labelKey)}
          {/* Today's estimates are dates, so the screen names the day they count from. */}
          {!legal && activeScreen.path === "/" ? (
            <>
              {" · "}
              <time dateTime={today}>{formatShortDate(today, locale)}</time>
            </>
          ) : null}
        </span>
      </header>
      {/* Before main: on wide screens the tabs are a rail left of the content, so they come first in focus order too. */}
      <TabBar pathname={pathname} activePath={activeScreen.path} onNavigate={navigate} />
      <main id="main" ref={mainRef} className="app-main" tabIndex={-1}>
        {/* Mounted empty from the start: screen readers announce text added to
            a live region, but often not a region that arrives already filled. */}
        <div role="status">
          {readOnly ? (
            <div className="utility-card utility-card--slim newer-data-notice">
              <p id="newer-data-notice" className="supporting-note supporting-note--icon">
                <AppIcon icon={CircleAlert} className="supporting-note__icon" />
                <span>{t("app.newerData")}</span>
              </p>
              <button type="button" className="text-action" onClick={() => window.location.reload()}>
                {t("common.reload")}
              </button>
            </div>
          ) : null}
          <UpdateNotice />
        </div>
        {storageError && !readOnly ? (
          <div className="utility-card utility-card--slim" role="alert">
            <p className="supporting-note supporting-note--icon supporting-note--error">
              <AppIcon icon={CircleAlert} className="supporting-note__icon" />
              <span>{t("app.storageError")}</span>
            </p>
          </div>
        ) : null}
        {legal ? (
          <Suspense fallback={null}>
            <LegalPage page={legal} />
          </Suspense>
        ) : (
          activeScreen.render(cycleHistoryDate)
        )}
      </main>
    </div>
  );
}
