import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { NativeActionButton } from "./native/native-action-button";

/** Uses the authenticated artifact cache. The hook releases playback on unmount. */
export function AudioFilePlayer({ uri }: { uri: string }) {
  const player = useAudioPlayer({ uri });
  const status = useAudioPlayerStatus(player);
  const { t } = useI18n();
  const active = useRef(true);
  const [starting, setStarting] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const tokens = useMobileTokens();
  const failed = playbackError || Boolean(status.error) || status.playbackState === "failed";
  return (
    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 24, gap: 12 }}>
      {failed ? (
        <Text style={{ color: tokens.destructive }}>{t("Could not play that clip.")}</Text>
      ) : (
        <NativeActionButton
          label={status.playing ? t("Pause") : t("Play")}
          disabled={!status.isLoaded || starting}
          prominence="secondary"
          onPress={() => {
            if (status.playing) {
              player.pause();
              return;
            }
            setStarting(true);
            void (async () => {
              try {
                if (
                  status.didJustFinish ||
                  (status.duration > 0 && status.currentTime >= status.duration)
                )
                  await player.seekTo(0);
                if (active.current) player.play();
              } catch {
                if (active.current) setPlaybackError(true);
              } finally {
                if (active.current) setStarting(false);
              }
            })();
          }}
        />
      )}
    </View>
  );
}
