// Conversational beats for a reserved, analytical speaker. Each track is a
// list of (seconds, value) pairs. The eyes move first and settle before the
// head. Leave blinks, breathing and articulation to their continuous layers.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const beats = {
  Listen: ["倾听", 2.3, {
    EyeBallY: [.19, .12, .55, .05, .79, .25, 1.25, .02],
    AngleY: [.22, 2, .61, 1, .85, -7, 1.19, 1, 1.55, -1],
    AngleZ: [.68, -5, 1.57, -4],
    BodyAngleY: [.4, 0, 1.04, -3, 1.44, -2],
    BrowLY: [.26, .23, 1.32, .12],
    BrowRY: [.33, .17, 1.38, .1],
  }],
  Question: ["追问", 2.45, {
    EyeBallX: [.17, -.29, .37, -.08, .85, .16, 1.82, .1],
    AngleX: [.34, -2, .77, -9, 1.78, -6],
    AngleY: [.22, 3, .72, -4.5, 1.61, -3],
    AngleZ: [.65, 8, 1.83, 6],
    BodyAngleZ: [.17, 0, .85, 2, 1.8, 1.6],
    BrowLY: [.21, .77, .45, .52, 1.66, .43],
    BrowRY: [.3, -.32, 1.62, -.2],
    BrowRAngle: [.46, -.43, 1.67, -.3],
  }],
  Correct: ["纠正", 2.1, {
    AngleX: [.28, -11, .62, 10, .95, -4, 1.23, 1],
    AngleY: [.23, 3, .82, 1, 1.18, -6, 1.53, -1],
    BodyAngleX: [.12, 0, .42, -3, .78, 2.6, 1.21, -1],
    EyeBallX: [.21, .24, .52, -.26, .88, .08, 1.11, 0],
    BrowLY: [.19, -.39, 1.18, -.31, 1.49, .08],
    BrowRY: [.23, -.46, 1.13, -.26, 1.52, .18],
    BrowLAngle: [.26, -.5, 1.12, -.31],
    BrowRAngle: [.3, -.56, 1.19, -.33],
  }],
  Reflect: ["思考", 2.85, {
    EyeBallX: [.16, .68, .78, .51, 1.17, .63, 1.61, .53, 1.79, -.12, 2.2, 0],
    EyeBallY: [.18, .49, 1.24, .36, 1.6, .32, 1.82, -.07, 2.23, 0],
    AngleX: [.11, 0, .68, 13, 1.69, 10, 2.27, -1],
    AngleY: [.56, 7, 1.55, 4, 2.17, -4, 2.49, 1],
    BodyAngleX: [.2, 0, .93, 3, 1.97, 2],
    BrowRY: [.42, .4, 1.48, .21, 1.96, .39],
    BrowLY: [.37, -.12, 1.32, -.26, 1.91, .35],
  }],
  Deflect: ["被夸", 3.25, {
    EyeBallX: [.16, .19, .34, -.8, 1.57, -.53, 1.85, .34, 2.3, .27, 2.76, 0],
    EyeBallY: [.22, .12, .58, -.42, 1.54, -.28, 1.88, -.1, 2.37, .11],
    AngleX: [.18, 2, .75, -20, 1.72, -16, 2.31, -9, 2.97, 1],
    AngleY: [.26, 4, .96, -7, 1.77, -5, 2.26, -9, 2.77, -2],
    AngleZ: [.69, -5, 1.74, -3, 2.62, 3],
    BodyAngleX: [.21, 0, .97, -5, 1.74, -4, 2.56, -2],
    BrowLY: [.19, .61, .54, -.33, 1.59, -.22, 2.35, .22],
    BrowRY: [.22, .49, .61, -.26, 1.68, -.15, 2.38, .18],
    Cheek: [.29, 0, .94, .86, 1.84, .79, 2.66, .4],
    MouthCornerL: [1.65, 0, 2.2, .43, 2.6, .29],
    MouthCornerR: [1.73, 0, 2.26, .32, 2.55, .24],
  }],
  Stay: ["陪伴", 3.1, {
    EyeBallY: [.35, -.38, .79, -.27, 1.04, .14, 2.58, .05],
    AngleY: [.65, -8, 1.53, -2, 2.56, -3],
    AngleZ: [1.14, 6, 2.33, 4],
    BodyAngleY: [.21, 0, 1.18, -5, 2.47, -4],
    BrowLAngle: [.49, .45, 1.55, .24, 2.49, .11],
    BrowRAngle: [.51, .41, 1.7, .25, 2.4, .1],
    MouthCornerL: [.97, 0, 1.68, .51, 2.56, .37],
    MouthCornerR: [1.04, 0, 1.76, .49, 2.54, .34],
  }],
};

export const reactions = Object.entries(beats).map(([name, [label]]) => ({
  name, label, file: `reaction-${name}.motion3.json`,
}));

export function motion(name, ids) {
  const [, duration, tracks] = beats[name];
  let count = 0;
  const curves = [];
  for (const [key, values] of Object.entries(tracks)) {
    const Id = "Param" + key;
    if (!ids.has(Id)) continue;
    const Segments = [0, 0];
    const keys = [...values, duration, 0];
    for (let i = 0; i < keys.length; i += 2) {
      const t = Segments.at(-2), v = Segments.at(-1);
      const end = keys[i], value = keys[i + 1];
      // Restricted cubic Bezier, horizontal tangents at both keys.
      const third = (end - t) / 3;
      Segments.push(1, t + third, v, end - third, value, end, value);
      count++;
    }
    curves.push({ Target: "Parameter", Id, Segments });
  }
  if (!count) throw Error("No compatible parameters for " + name);
  return {
    Version: 3,
    Meta: {
      Duration: duration, Fps: 30, Loop: false, AreBeziersRestricted: true,
      FadeInTime: .16, FadeOutTime: .35, CurveCount: curves.length,
      TotalSegmentCount: count, TotalPointCount: curves.length + 3 * count,
      UserDataCount: 0, TotalUserDataSize: 0,
    },
    Curves: curves,
  };
}

// Only called on a newly compiled, private PSD2Live export.
export async function addReactions(dir) {
  const manifest = join(dir, "avatar.model3.json");
  const model = JSON.parse(await readFile(manifest, "utf8"));
  const info = JSON.parse(await readFile(join(dir, "avatar.cdi3.json"), "utf8"));
  const ids = new Set(info.Parameters.map(p => p.Id));
  const groups = model.FileReferences.Motions ??= {};
  for (const { name, file } of reactions) {
    const key = "React" + name;
    if (Object.hasOwn(groups, key)) throw Error("Existing motion group " + key);
    await writeFile(join(dir, file), JSON.stringify(motion(name, ids)) + "\n", { flag: "wx" });
    groups[key] = [{ File: file }];
  }
  await writeFile(manifest, JSON.stringify(model, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await addReactions(process.argv[2]);
}
