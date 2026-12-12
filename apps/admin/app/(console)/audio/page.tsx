"use client";

import { isCloudDataMode } from "@/lib/data-mode";
import CloudAudioPage from "./cloud-audio";
import LegacyAudioPage from "./legacy-audio";

export default function AudioPage() {
  return isCloudDataMode() ? <CloudAudioPage /> : <LegacyAudioPage />;
}
