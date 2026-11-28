// PRUEBA: ningun archivo de codigo del proyecto tiene caracteres combinantes
// (U+0300 a U+036F: los acentos sueltos que deja normalize('NFD')) escritos en
// crudo. El rango de sinAcentos se escribe con sus codigos (barra-u 0300 a
// barra-u 036f): en crudo se rompe al copiar y pegar, y el buscador deja de
// encontrar lo que tiene acento sin avisar. Recorre todos los .js, .mjs, .cjs,
// .py, .gs y .html del proyecto (sin node_modules ni .git).
// Este archivo no tiene ninguno en crudo ni secuencias de escape: el patron se
// arma con String.fromCharCode, asi ninguna herramienta lo puede convertir.
// Uso: node test/pedidos/prueba_rango_acentos.mjs [raiz]   (por defecto, el proyecto)
// Termina con codigo 1 si encuentra alguno.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const raiz = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXT = new Set(['.js', '.mjs', '.cjs', '.py', '.gs', '.html']);
const SALTAR = new Set(['node_modules', '.git', '__pycache__']);
const CRUDO = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']');
const COMO_ESCRIBIRLO = '\\' + 'u0300-' + '\\' + 'u036f';

const inicio = Date.now();
const archivos = [];
(function recorrer(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SALTAR.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) recorrer(p);
    else if (EXT.has(path.extname(e.name).toLowerCase())) archivos.push(p);
  }
})(raiz);

const hallados = [];
for (const a of archivos) {
  fs.readFileSync(a, 'utf8').split(/\r?\n/).forEach((linea, i) => {
    if (CRUDO.test(linea)) hallados.push(`${path.relative(raiz, a)}:${i + 1}`);
  });
}

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
// Que no pase sin haber mirado nada (una raiz equivocada daria 0 archivos)
ver('recorrio archivos de codigo', archivos.length > 0, raiz);
ver('ningun acento suelto (U+0300 a U+036F) escrito en crudo: usar ' + COMO_ESCRIBIRLO, hallados.length === 0,
  '\n  ' + hallados.join('\n  '));
console.log(`${archivos.length} archivos en ${Date.now() - inicio} ms`);
console.log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
