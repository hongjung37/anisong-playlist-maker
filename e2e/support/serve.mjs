/**
 * E2E 서버. `node e2e/support/serve.mjs local|public`
 * 빈 데이터 폴더로 시작하고, 외부 요청을 가로챈 뒤에 Next.js를 띄운다.
 */
import { mkdirSync, rmSync } from "node:fs";
import {
  dataDirFor,
  externalLogFor,
  LOCAL_PORT,
  PUBLIC_PORT,
  serverEnv,
} from "./env.mjs";

const mode = process.argv[2] === "public" ? "public" : "local";
const port = mode === "public" ? PUBLIC_PORT : LOCAL_PORT;

rmSync(dataDirFor(mode), { recursive: true, force: true });
rmSync(externalLogFor(mode), { force: true });
mkdirSync(dataDirFor(mode), { recursive: true });
Object.assign(process.env, serverEnv(mode));

await import("./external-mock.mjs");
process.argv = [process.argv[0], "next", "start", "-p", String(port)];
await import("next/dist/bin/next");
