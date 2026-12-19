/** Only these local models can be selected by the deployed persona. */
const hiyori = { id: "hiyori", dir: "models/hiyori/", file: "Hiyori.model3.json", eyes: 0.315 } as const;
const kurisu = { id: "kurisu-v4", dir: "models/kurisu-v4/", file: "avatar.model3.json", eyes: 0.392 } as const;

export function avatarProfile(persona: string | undefined, bench: boolean) {
  // Keep the original R4 benchmark comparable across releases.
  return !bench && persona === "kurisu" ? kurisu : hiyori;
}
