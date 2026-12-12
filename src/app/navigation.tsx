import { CalendarDays, House, Settings2 } from "lucide-react";
import type { ReactElement } from "react";
import type { IsoDate } from "../domain/types";
import { CalendarScreen } from "../features/calendar/CalendarScreen";
import { SettingsScreen } from "../features/settings/SettingsScreen";
import { TodayScreen } from "../features/today/TodayScreen";

interface AppScreen {
  path: "/" | "/calendar" | "/settings";
  labelKey: string;
  icon: typeof House;
  render: (cycleHistoryDate?: IsoDate) => ReactElement;
}

export const appScreens = [
  {
    path: "/",
    labelKey: "nav.today",
    icon: House,
    render: (restoreCycle?: IsoDate) => <TodayScreen key={restoreCycle} restoreCycle={restoreCycle} />,
  },
  {
    path: "/calendar",
    labelKey: "nav.calendar",
    icon: CalendarDays,
    render: (focusDate?: IsoDate) => <CalendarScreen focusDate={focusDate} />,
  },
  {
    path: "/settings",
    labelKey: "nav.settings",
    icon: Settings2,
    render: () => <SettingsScreen />,
  },
] as const satisfies readonly AppScreen[];

export function getAppScreen(pathname: string) {
  return appScreens.find((screen) => screen.path === pathname) ?? appScreens[0];
}
