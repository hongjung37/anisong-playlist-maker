/**
 * E2E용 빌드. 결과를 .next가 아닌 .next-e2e에 둔다.
 * Next.js는 빌드 폴더에 맞춰 tsconfig.json과 next-env.d.ts를 고치므로, 끝나면
 * 원래 내용으로 되돌린다.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { BASE_ENV } from "./env.mjs";

const touched = ["tsconfig.json", "next-env.d.ts"].map((file) => ({
  file,
  content: existsSync(file) ? readFileSync(file) : null,
}));

/** @type {number | null} */
let status = 1;
try {
  ({ status } = spawnSync(
    process.execPath,
    ["node_modules/next/dist/bin/next", "build"],
    { stdio: "inherit", env: { ...process.env, ...BASE_ENV } }
  ));
} finally {
  for (const { file, content } of touched) {
    if (content) writeFileSync(file, content);
    else rmSync(file, { force: true });
  }
}
process.exit(status ?? 1);
