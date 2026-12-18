import { useGlobalSearchParams, usePathname, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { selectedSpaceId, subscribeSpaceSelection } from "../lib/api/api";
import { useI18n } from "../lib/i18n/i18n";
import {
  chooseInboxWidth,
  closesSplitPane,
  inboxPaneWidth,
  setInboxHidden,
  useSplitView,
} from "../lib/layout/split-view";
import { useMobileTokens } from "../lib/native/native";
import { PaneLayoutContext } from "../lib/pane-layout";

const FULL_WINDOW_ROUTES = new Set(["/sign-in", "/server", "/image", "/computer", "/share"]);
const GRAB_WIDTH = 24;

/** The stack stays mounted in the same child position through resizing and folding. */
export function SplitFrame({
  children,
  inbox,
}: {
  children: ReactNode;
  inbox(onSelectSpace: (spaceId: string) => void): ReactNode;
}) {
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const router = useRouter();
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const view = useSplitView();
  const { split, inboxShown, inboxWidth, foldGap, foldActive, windowWidth } = view;
  const home = pathname === "/";
  const showsInbox = split && (home || inboxShown) && !FULL_WINDOW_ROUTES.has(pathname);
  const routeKey = JSON.stringify([pathname, params]);
  const route = useRef({ pathname, spaceId: home ? null : selectedSpaceId() });
  useEffect(() => {
    route.current = { pathname, spaceId: home ? null : selectedSpaceId() };
  }, [routeKey, pathname, home]);
  const closeOldSpace = (spaceId: string | null) => {
    if (closesSplitPane(route.current.pathname, route.current.spaceId, spaceId)) {
      route.current = { pathname: "/", spaceId: null };
      router.dismissTo("/");
    }
  };
  const closeRef = useRef(closeOldSpace);
  closeRef.current = closeOldSpace;
  useEffect(() => subscribeSpaceSelection(() => closeRef.current(selectedSpaceId())), []);
  useEffect(() => {
    if (home) setInboxHidden(false);
  }, [home]);
  const paneWidth = useSharedValue(inboxWidth);
  const dragStart = useRef(inboxWidth);
  useEffect(() => {
    paneWidth.value = inboxWidth;
  }, [inboxWidth, paneWidth]);
  const resize = Gesture.Pan()
    .enabled(!foldActive)
    .runOnJS(true)
    .activeOffsetX([-4, 4])
    .onStart(() => {
      dragStart.current = paneWidth.value;
    })
    .onUpdate((event) => {
      paneWidth.value = inboxPaneWidth(windowWidth, dragStart.current + event.translationX);
    })
    .onEnd((_event, success) => {
      if (success) chooseInboxWidth(paneWidth.value);
    });
  const paneStyle = useAnimatedStyle(() => ({ width: paneWidth.value }));
  const handleStyle = useAnimatedStyle(() => ({ left: paneWidth.value - GRAB_WIDTH / 2 }));
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      {showsInbox ? (
        <Animated.View
          style={[
            paneStyle,
            { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: tokens.border },
          ]}
        >
          <PaneLayoutContext.Provider
            value={{ width: inboxWidth, inboxBeside: false, outerLeft: true, outerRight: false }}
          >
            {inbox((spaceId) => closeRef.current(spaceId))}
          </PaneLayoutContext.Provider>
        </Animated.View>
      ) : null}
      <View style={{ flex: 1, marginLeft: showsInbox ? foldGap : 0 }}>
        <PaneLayoutContext.Provider
          value={{
            width: showsInbox ? windowWidth - inboxWidth - foldGap : windowWidth,
            inboxBeside: showsInbox,
            outerLeft: !showsInbox,
            outerRight: true,
          }}
        >
          {children}
        </PaneLayoutContext.Provider>
      </View>
      {showsInbox && !foldActive ? (
        <GestureDetector gesture={resize}>
          <Animated.View
            collapsable={false}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={t("Resize chat list")}
            accessibilityValue={{ min: 240, max: windowWidth - 360, now: inboxWidth }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === "increment" || nativeEvent.actionName === "decrement")
                chooseInboxWidth(
                  inboxPaneWidth(
                    windowWidth,
                    inboxWidth + (nativeEvent.actionName === "increment" ? 24 : -24),
                  ),
                );
            }}
            style={[
              {
                position: "absolute",
                top: 0,
                bottom: 0,
                width: GRAB_WIDTH,
                alignItems: "center",
                justifyContent: "center",
              },
              handleStyle,
            ]}
          >
            <View
              style={{ width: 3, height: 28, borderRadius: 2, backgroundColor: tokens.border }}
            />
          </Animated.View>
        </GestureDetector>
      ) : null}
    </View>
  );
}
