import type { AnyApp } from "../flow.ts";
import { pitlaneApp } from "./pitlane/index.tsx";
import { excalidrawApp } from "./excalidraw/index.tsx";
import { cartApp } from "./cart/index.tsx";
import { calendarApp } from "./calendar/index.tsx";

export const APPS: AnyApp[] = [pitlaneApp as AnyApp, excalidrawApp as AnyApp, cartApp as AnyApp, calendarApp as AnyApp];
