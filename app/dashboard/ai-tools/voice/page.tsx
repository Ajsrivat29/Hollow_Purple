import type { Metadata } from "next";

import { Tab } from "@/components/dashboard/Tab";
import { VoiceScreen } from "@/components/voice/VoiceScreen";

export const metadata: Metadata = {
  title: "Voice Inbox — Essex Local dashboard",
  description: "Say what happened and get your to-dos, supply notes, replies and a post. Private to you.",
};

export default function VoicePage() {
  return (
    <Tab id="ai-tools">
      <VoiceScreen />
    </Tab>
  );
}
