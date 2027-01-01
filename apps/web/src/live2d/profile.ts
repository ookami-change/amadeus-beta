/** Only these local models can be selected by the deployed persona. */
const hiyori = {
  id: "hiyori", dir: "models/hiyori/", file: "Hiyori.model3.json", eyes: 0.315,
  framing: () => ({ height: 2.9, x: 0, y: -0.48 }),
} as const;

// Vite and the face mesh must use the same export. The two rigs have different UVs.
export const kurisu = {
  id: "kurisu-v4", dir: "models/kurisu-v4/", file: "avatar.model3.json", rig: "portrait",
  framing(aspect: number) {
    // Hair spans 41% of the model. Leave room for its sway on tall phones,
    // keeping the bottom edge of the coat just below the viewport.
    const height = Math.min(2.12, 4.2 * aspect);
    return { height, x: 0, y: Math.min(0, (height - 2.08) / 2) };
  },
} as const;

export const frieren = {
  id: "frieren", dir: "models/frieren-v2/", file: "avatar.model3.json", rig: "portrait",
  framing(aspect: number) {
    // Ear tip span 66% of the artboard. Keep both tips inside the frame.
    const height = Math.min(2.26, aspect * 2.43);
    return { height, x: 0, y: Math.min(.88 - .438 * height, (height - 2.02) / 2) };
  },
} as const;

export const frierenFull = { ...frieren, dir: "models/frieren-full/", rig: "full" } as const;

export function avatarProfile(persona: string | undefined, bench: boolean) {
  // Keep the original R4 benchmark comparable across releases.
  if (!bench && persona === "frieren") return frieren;
  return !bench && persona === "kurisu" ? kurisu : hiyori;
}
