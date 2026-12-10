import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { columnName, decodeText, isTable, parseDelimited, readTable, writeWorkbook } from '../../src/editeur/tableur';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
/** Octets d'un texte dans un ancien encodage, d'après la table des quelques lettres qui en sortent. */
const bytesOf = (text: string, table: Record<string, number>) => new Uint8Array([...text].map((c) => table[c] ?? c.charCodeAt(0)));

describe('classeurs Excel', () => {
  it('lit un classeur écrit par un autre logiciel : textes, nombres, date, cases vides, feuilles visibles seulement', async () => {
    const sheets = await readTable('oeuvres.xlsx', fixture('tableau-openpyxl.xlsx'));
    expect(sheets.map((s) => s.name)).toEqual(['Œuvres', 'Notes']);
    const rows = sheets[0].rows;
    expect(rows[0]).toEqual(['Inventaire de l’exposition']);
    expect(rows[1]).toEqual([]);
    expect(rows[2]).toEqual(['Photo', 'Titre', 'Artiste', 'Date', 'Hauteur (cm)', 'Largeur (cm)', 'Commentaire', 'Salle']);
    expect(rows[3]).toEqual(['iris.jpg', 'Les Iris', 'Vincent van Gogh', '1889', '71', '93', 'Peint à Saint-Rémy,\nau printemps.', 'Première salle']);
    expect(rows[4].slice(0, 7)).toEqual(['la-grande-vague.jpg', 'Sous la grande vague au large de Kanagawa', 'Katsushika Hokusai', 'vers 1831', '25.7', '37.9', 'Estampe « nishiki-e » & gravure sur bois.']);
    // Une date saisie comme date s'écrit à la française ; une case vide reste vide, même au milieu de la ligne.
    expect(rows[5]).toEqual(['deux-soeurs.jpg', 'Deux sœurs (Sur la terrasse)', 'Pierre-Auguste Renoir', '12/05/1920', '100.5', '', '', 'Deuxième salle', 'colonne lointaine']);
    expect(sheets[1].rows).toEqual([['Une autre feuille']]);
  });

  it('lit une date d’un classeur au calendrier de 1904, celui des anciens Excel pour Mac', async () => {
    const [sheet] = await readTable('ancien.xlsx', fixture('tableau-1904.xlsx'));
    expect(sheet.rows).toEqual([['Photo', 'Date'], ['a.jpg', '12/05/1920']]);
  });

  it('lit un classeur enregistré par LibreOffice', async () => {
    const [sheet] = await readTable('libre.xlsx', fixture('tableau-libreoffice.xlsx'));
    expect(sheet.rows).toEqual([
      ['Photo', 'Titre', 'Artiste', 'Date', 'Commentaire'],
      ['iris.jpg', 'Les Iris', 'Vincent van Gogh', '1889', 'Une ligne;\navec un retour'],
      ['cour-tetouan.jpg', 'Cour à Tétouan', 'Mariano Fortuny', '1871'],
    ]);
  });

  it('relit à l’identique le classeur qu’il écrit', async () => {
    const bytes = writeWorkbook([
      {
        name: 'Œuvres',
        header: true,
        widths: [20, 30, 12],
        wrap: [1],
        lists: [{ column: 0, source: 'Salles!$A$1:$A$2', rows: 100 }],
        rows: [
          ['Photo', 'Titre', 'Hauteur (cm)'],
          ['iris.jpg', 'Les <Iris> & « autres »\nsur deux lignes', 71],
          ['', '  espaces gardés  ', 0.5],
        ],
      },
      { name: 'Salles', rows: [['Première salle'], ['Deuxième salle']] },
    ]);
    const sheets = await readTable('modele.xlsx', bytes);
    expect(sheets).toEqual([
      { name: 'Œuvres', rows: [['Photo', 'Titre', 'Hauteur (cm)'], ['iris.jpg', 'Les <Iris> & « autres »\nsur deux lignes', '71'], ['', '  espaces gardés  ', '0.5']] },
      { name: 'Salles', rows: [['Première salle'], ['Deuxième salle']] },
    ]);
    // Le même tableau donne toujours le même fichier.
    expect(writeWorkbook([{ name: 'A', rows: [['x']] }])).toEqual(writeWorkbook([{ name: 'A', rows: [['x']] }]));
  });

  it('dit simplement ce qu’il ne sait pas lire, et comment s’en sortir', async () => {
    await expect(readTable('oeuvres.numbers', new Uint8Array([1, 2, 3]))).rejects.toThrow(/Numbers : Fichier, Exporter vers, Excel/);
    await expect(readTable('oeuvres.ods', new Uint8Array([1, 2, 3]))).rejects.toThrow(/LibreOffice/);
    await expect(readTable('oeuvres.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).rejects.toThrow(/ancien format d’Excel/);
    await expect(readTable('oeuvres.xlsx', new TextEncoder().encode('ceci n’est pas un classeur'))).rejects.toThrow(/abîmé/);
    await expect(readTable('coupe.xlsx', fixture('tableau-openpyxl.xlsx').subarray(0, 400))).rejects.toThrow(/abîmé/);
  });

  it('nomme les colonnes comme Excel', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });
});

describe('textes à séparateurs', () => {
  it('point-virgule, guillemets, séparateur et retour à la ligne dans une case, marque UTF-8', async () => {
    const text = '﻿Photo;Titre;Commentaire\r\niris.jpg;"Les Iris; détail";"Deux\r\nlignes, et ""guillemets"""\r\n';
    expect(parseDelimited(text)).toEqual([
      ['Photo', 'Titre', 'Commentaire'],
      ['iris.jpg', 'Les Iris; détail', 'Deux\nlignes, et "guillemets"'],
    ]);
    const [sheet] = await readTable('oeuvres.csv', new TextEncoder().encode(text));
    expect(sheet.rows[1][2]).toBe('Deux\nlignes, et "guillemets"');
  });

  it('virgule ou tabulation, selon la première ligne ; cases vides gardées', () => {
    expect(parseDelimited('Photo,Titre,Date\niris.jpg,,1889\n')).toEqual([['Photo', 'Titre', 'Date'], ['iris.jpg', '', '1889']]);
    expect(parseDelimited('Photo\tTitre\na.jpg\tUn, deux ; trois')).toEqual([['Photo', 'Titre'], ['a.jpg', 'Un, deux ; trois']]);
    // Anciens Mac : une fin de ligne faite d'un seul retour chariot.
    expect(parseDelimited('Photo;Titre\ra.jpg;A\rb.jpg;B')).toEqual([['Photo', 'Titre'], ['a.jpg', 'A'], ['b.jpg', 'B']]);
  });

  it('reconnaît l’encodage : UTF-8, Windows, Mac Roman, UTF-16', () => {
    const word = 'Été à Fès, façade';
    expect(decodeText(new TextEncoder().encode(word))).toBe(word);
    expect(decodeText(bytesOf(word, { É: 0xc9, é: 0xe9, à: 0xe0, è: 0xe8, ç: 0xe7 }))).toBe(word);
    expect(decodeText(bytesOf(word, { É: 0x83, é: 0x8e, à: 0x88, è: 0x8f, ç: 0x8d }))).toBe(word);
    // Sous Windows, l'apostrophe courbe tombe parmi les octets du Mac Roman : les lettres accentuées tranchent.
    expect(decodeText(bytesOf('L’été, l’œuvre', { '’': 0x92, é: 0xe9, œ: 0x9c }))).toBe('L’été, l’œuvre');
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...word].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
    expect(decodeText(utf16)).toBe(word);
  });
});

describe('fichiers reconnus comme tableaux', () => {
  it('garde les tableaux, laisse les photos, les fichiers cachés et les verrous d’Excel', () => {
    expect(['oeuvres.xlsx', 'dossier/Tableau.CSV', 'liste.tsv', 'vieux.xls', 'mac.numbers'].every(isTable)).toBe(true);
    expect(['~$oeuvres.xlsx', '.oeuvres.csv', 'iris.jpg', 'notes.txt', 'oeuvres.xlsx.pdf'].some(isTable)).toBe(false);
  });
});
