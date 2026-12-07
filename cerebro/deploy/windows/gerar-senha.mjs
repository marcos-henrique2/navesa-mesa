#!/usr/bin/env node
// Gera o hash scrypt da senha da tela de login do cérebro (CEREBRO_SENHA_HASH).
// Uso: node gerar-senha.mjs        → pede a senha duas vezes (sem eco) e imprime SÓ o hash no stdout.
//      echo senha | node gerar-senha.mjs   (sem terminal: lê uma linha do stdin; usado nos testes)
// Mesmo formato de cerebro/src/web/auth-web.ts (hashSenha): scrypt:N:r:p:<sal>:<hash>, base64url,
// sem "$" (o --env-file do Node não gosta). A senha em claro nunca é gravada.
import { randomBytes, scrypt } from "node:crypto";
import { createInterface } from "node:readline";

const N = 32768, R = 8, P = 1, KEYLEN = 32, MIN = 10;

function perguntarOculto(texto) {
  return new Promise((ok) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    let mudo = false;
    rl._writeToOutput = (s) => { if (!mudo) process.stderr.write(s); };
    rl.question(texto, (r) => { rl.close(); process.stderr.write("\n"); ok(r); });
    mudo = true;
  });
}

async function lerStdin() {
  let s = "";
  for await (const c of process.stdin) s += c;
  return s.split(/\r?\n/)[0] ?? "";
}

let senha;
if (process.stdin.isTTY) {
  senha = await perguntarOculto("Senha da tela de login do cérebro: ");
  const conf = await perguntarOculto("Repita a senha: ");
  if (senha !== conf) {
    process.stderr.write("As senhas não conferem.\n");
    process.exit(1);
  }
} else {
  senha = await lerStdin();
}
if (senha.length < MIN) {
  process.stderr.write(`A senha precisa ter pelo menos ${MIN} caracteres.\n`);
  process.exit(1);
}
const sal = randomBytes(16);
const k = await new Promise((ok, falha) =>
  scrypt(senha, sal, KEYLEN, { N, r: R, p: P, maxmem: 256 * N * R }, (e, d) => (e ? falha(e) : ok(d))));
process.stdout.write(`scrypt:${N}:${R}:${P}:${sal.toString("base64url")}:${k.toString("base64url")}\n`);
