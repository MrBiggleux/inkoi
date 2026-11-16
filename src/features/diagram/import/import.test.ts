import { deflateSync, strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { emptyDiagram } from '../ops';
import { htmlToText, ImportError, mergeImported, nearestHue, shapeFromName } from './common';
import { drawioShape, parseStyle, readDrawio } from './drawio';
import { readVsdx } from './vsdx';

const page1 = `<mxGraphModel dx="1000" dy="600" grid="1"><root>
  <mxCell id="0"/><mxCell id="1" parent="0"/>
  <mxCell id="start" value="Début" style="ellipse;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="1">
    <mxGeometry x="40" y="40" width="120" height="60" as="geometry"/></mxCell>
  <mxCell id="dec" value="Valide&lt;br&gt;?" style="rhombus;whiteSpace=wrap;html=1;fontStyle=1;fontSize=16;" vertex="1" parent="1">
    <mxGeometry x="40" y="160" width="120" height="80" as="geometry"/></mxCell>
  <mxCell id="db" value="Clients" style="shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;size=15;" vertex="1" parent="1">
    <mxGeometry x="240" y="170" width="60" height="80" as="geometry"/></mxCell>
  <mxCell id="e1" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;exitX=0.5;exitY=1;exitDx=0;exitDy=0;entryX=0.5;entryY=0;" edge="1" parent="1" source="start" target="dec">
    <mxGeometry relative="1" as="geometry"/></mxCell>
  <mxCell id="e1l" value="ensuite" style="edgeLabel;html=1;align=center;" vertex="1" connectable="0" parent="e1">
    <mxGeometry x="-0.2" relative="1" as="geometry"><mxPoint as="offset"/></mxGeometry></mxCell>
  <mxCell id="e2" value="lit" style="dashed=1;endArrow=none;startArrow=classic;strokeColor=#b85450;" edge="1" parent="1" source="dec" target="db">
    <mxGeometry relative="1" as="geometry"/></mxCell>
  <mxCell id="lost" style="endArrow=classic;" edge="1" parent="1" source="dec">
    <mxGeometry relative="1" as="geometry"><mxPoint x="400" y="400" as="targetPoint"/></mxGeometry></mxCell>
  <mxCell id="lane" value="Équipe" style="swimlane;whiteSpace=wrap;html=1;" vertex="1" parent="1">
    <mxGeometry x="400" y="0" width="300" height="200" as="geometry"/></mxCell>
  <mxCell id="task" value="Traiter" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="lane">
    <mxGeometry x="20" y="40" width="100" height="40" as="geometry"/></mxCell>
  <mxCell id="cls" value="Client" style="swimlane;fontStyle=1;childLayout=stackLayout;horizontal=1;startSize=26;" vertex="1" parent="1">
    <mxGeometry x="40" y="300" width="160" height="86" as="geometry"/></mxCell>
  <mxCell id="f1" value="+ nom: string" style="text;strokeColor=none;fillColor=none;" vertex="1" parent="cls">
    <mxGeometry y="26" width="160" height="26" as="geometry"/></mxCell>
  <mxCell id="sep" value="" style="line;strokeWidth=1;" vertex="1" parent="cls">
    <mxGeometry y="52" width="160" height="8" as="geometry"/></mxCell>
  <mxCell id="m1" value="+ payer()" style="text;" vertex="1" parent="cls">
    <mxGeometry y="60" width="160" height="26" as="geometry"/></mxCell>
  <UserObject label="Serveur web" id="srv">
    <mxCell style="shape=mxgraph.cisco.servers.fileserver;html=1;" vertex="1" parent="1">
      <mxGeometry x="760" y="40" width="43" height="62" as="geometry"/></mxCell></UserObject>
  <mxCell id="img" style="shape=image;image=data:image/png,AAAA;" vertex="1" parent="1">
    <mxGeometry x="900" y="40" width="40" height="40" as="geometry"/></mxCell>
</root></mxGraphModel>`;

const page2 = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
  <mxCell id="a" value="A" style="shape=mxgraph.flowchart.terminator;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="100" height="40" as="geometry"/></mxCell>
  <mxCell id="b" value="B" style="shape=mxgraph.bpmn.gateway2;gwType=parallel;" vertex="1" parent="1"><mxGeometry x="0" y="100" width="50" height="50" as="geometry"/></mxCell>
  <mxCell id="ab" style="curved=1;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel>`;

/** Page compressée comme draw.io : encodage d'URL, DEFLATE brut, base64. */
const compress = (model: string) =>
  btoa(String.fromCharCode(...deflateSync(strToU8(encodeURIComponent(model)))));

const drawio = `<mxfile host="app.diagrams.net"><diagram id="p1" name="Processus">${page1}</diagram><diagram id="p2" name="Compressée">${compress(page2)}</diagram></mxfile>`;

describe('import draw.io', () => {
  it('pages, formes, géométrie relative, styles', () => {
    const pages = readDrawio(drawio);
    expect(pages.map((p) => p.name)).toEqual(['Processus', 'Compressée']);
    const { nodes, edges, skipped } = pages[0].read();
    const by = Object.fromEntries(nodes.map((n) => [n.id, n]));
    expect(by.start).toMatchObject({
      shape: 'ellipse',
      x: 40,
      y: 40,
      width: 120,
      height: 60,
      text: 'Début',
    });
    expect(by.start.style?.hue).toBe('green');
    expect(by.dec).toMatchObject({
      shape: 'diamond',
      text: 'Valide\n?',
      style: { bold: true, fontSize: 16 },
    });
    expect(by.db.shape).toBe('cylinder');
    // Couloir : forme conteneur ; sa tâche est placée en absolu.
    expect(by.lane.shape).toBe('container');
    expect(by.task).toMatchObject({ shape: 'rounded', x: 420, y: 40 });
    // Classe UML : lignes regroupées en compartiments, sans formes à part.
    expect(by.cls).toMatchObject({
      shape: 'umlClass',
      text: 'Client\n--\n+ nom: string\n--\n+ payer()',
    });
    expect(by.f1).toBeUndefined();
    expect(by.srv).toMatchObject({ shape: 'netServer', text: 'Serveur web' });
    // Image et connecteur sans extrémité : ignorés et comptés.
    expect(by.img).toBeUndefined();
    expect(skipped).toBe(2);
    const e1 = edges.find((e) => e.id === 'e1')!;
    expect(e1).toMatchObject({
      source: 'start',
      target: 'dec',
      path: 'step',
      arrow: 'end',
      label: 'ensuite',
      sourceSide: 'bottom',
      targetSide: 'top',
    });
    // Flèche au départ seulement : sens inversé, flèche à l'arrivée.
    const e2 = edges.find((e) => e.id === 'e2')!;
    expect(e2).toMatchObject({
      source: 'db',
      target: 'dec',
      arrow: 'end',
      dashed: true,
      label: 'lit',
      hue: 'red',
      path: 'straight',
    });
  });

  it('page compressée, fichier .drawio.svg, modèle seul', () => {
    const second = readDrawio(drawio)[1].read();
    expect(second.nodes.map((n) => n.shape)).toEqual(['flowTerminator', 'bpmnParallel']);
    expect(second.edges[0].path).toBe('curve');
    const escaped = drawio
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" content="${escaped}"><g/></svg>`;
    expect(readDrawio(svg).map((p) => p.name)).toEqual(['Processus', 'Compressée']);
    expect(readDrawio(page2)[0].read().nodes).toHaveLength(2);
  });

  it('refus : texte qui n’est pas un diagramme', () => {
    expect(() => readDrawio('<html><body/></html>')).toThrow(ImportError);
    expect(() => readDrawio('pas du xml <')).toThrow(ImportError);
  });

  it('styles et formes', () => {
    expect(parseStyle('ellipse;rounded=1;fillColor=#fff')).toEqual({
      _name: 'ellipse',
      rounded: '1',
      fillColor: '#fff',
    });
    expect(drawioShape(parseStyle('ellipse;'), 80, 80)).toBe('circle');
    expect(drawioShape(parseStyle('shape=mxgraph.flowchart.manual_input;'), 1, 1)).toBe(
      'flowManualInput',
    );
    expect(drawioShape(parseStyle('shape=mxgraph.aws4.resourceIcon;resIcon=x;'), 1, 1)).toBe(
      'rectangle',
    );
    expect(drawioShape(parseStyle('shape=mxgraph.networks.router;'), 1, 1)).toBe('netRouter');
    expect(drawioShape(parseStyle('whiteSpace=wrap;'), 1, 1)).toBe('rectangle');
  });
});

const NS =
  'xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const RELS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const cells = (values: Record<string, string | number>) =>
  Object.entries(values)
    .map(([n, v]) => `<Cell N="${n}" V="${v}"/>`)
    .join('');
const master = (cellValues: Record<string, string | number>, geometry = '') =>
  `<MasterContents ${NS}><Shapes><Shape ID="5" Type="Shape">${cells(cellValues)}${geometry}</Shape></Shapes></MasterContents>`;

function vsdx(): Uint8Array {
  const files: Record<string, string> = {
    'visio/pages/pages.xml': `<Pages ${NS}>
      <Page ID="0" NameU="Page-1" Name="Processus"><PageSheet>${cells({ PageWidth: 8.5, PageHeight: 11 })}</PageSheet><Rel r:id="rId1"/></Page>
      <Page ID="1" NameU="Fond" Name="Fond" Background="1"><PageSheet>${cells({ PageHeight: 11 })}</PageSheet><Rel r:id="rId2"/></Page></Pages>`,
    'visio/pages/_rels/pages.xml.rels': `<Relationships ${RELS}><Relationship Id="rId1" Type="page" Target="page1.xml"/><Relationship Id="rId2" Type="page" Target="page2.xml"/></Relationships>`,
    'visio/masters/masters.xml': `<Masters ${NS}>
      <Master ID="2" NameU="Process" Name="Processus"><Rel r:id="rId1"/></Master>
      <Master ID="3" NameU="Decision" Name="Décision"><Rel r:id="rId2"/></Master>
      <Master ID="4" NameU="Dynamic connector" Name="Connecteur dynamique"><Rel r:id="rId3"/></Master>
      <Master ID="5" NameU="Server" Name="Serveur"><Rel r:id="rId4"/></Master></Masters>`,
    'visio/masters/_rels/masters.xml.rels': `<Relationships ${RELS}>
      <Relationship Id="rId1" Target="master1.xml"/><Relationship Id="rId2" Target="master2.xml"/>
      <Relationship Id="rId3" Target="master3.xml"/><Relationship Id="rId4" Target="master4.xml"/></Relationships>`,
    'visio/masters/master1.xml': master({ Width: 1, Height: 0.75, LocPinX: 0.5, LocPinY: 0.375 }),
    'visio/masters/master2.xml': master({ Width: 1, Height: 0.75 }),
    'visio/masters/master3.xml': master({ BeginX: 0, BeginY: 0, EndX: 1, EndY: 0, EndArrow: 13 }),
    'visio/masters/master4.xml': master({ Width: 0.5, Height: 0.75 }),
    'visio/pages/page1.xml': `<PageContents ${NS}><Shapes>
      <Shape ID="1" Type="Shape" Master="2">${cells({ PinX: 2, PinY: 10 })}<Text>Saisir</Text></Shape>
      <Shape ID="2" Type="Shape" Master="3">${cells({ PinX: 2, PinY: 8, Width: 1.5, Height: 1, FillForegnd: '#ff0000' })}<Text>OK ?</Text></Shape>
      <Shape ID="3" Type="Shape" Master="4">${cells({ BeginX: 2, BeginY: 9.6, EndX: 2, EndY: 8.5, LinePattern: 2 })}<Text>suite</Text></Shape>
      <Shape ID="4" Type="Group">${cells({ PinX: 5, PinY: 5, Width: 2, Height: 2, LocPinX: 1, LocPinY: 1 })}<Shapes>
        <Shape ID="5" Type="Shape">${cells({ PinX: 0.5, PinY: 0.5, Width: 1, Height: 1 })}<Section N="Geometry" IX="0"><Row T="Ellipse" IX="1"/></Section><Text>Rond</Text></Shape>
      </Shapes></Shape>
      <Shape ID="6" Type="Foreign">${cells({ PinX: 6, PinY: 2, Width: 1, Height: 1 })}</Shape>
      <Shape ID="7" Type="Shape" Master="5">${cells({ PinX: 6, PinY: 9 })}<Text>Web</Text></Shape>
      <Shape ID="8" Type="Shape" Master="4">${cells({ BeginX: 0, EndX: 1 })}</Shape>
    </Shapes><Connects>
      <Connect FromSheet="3" FromCell="BeginX" ToSheet="1" ToCell="PinX"/>
      <Connect FromSheet="3" FromCell="EndX" ToSheet="2" ToCell="PinX"/>
    </Connects></PageContents>`,
  };
  // `new Uint8Array` : sous jsdom, le tableau de fflate vient d'un autre « royaume » JavaScript
  // et passerait pour un dossier.
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new Uint8Array(strToU8(v))])),
  );
}

describe('import Visio (.vsdx)', () => {
  it('pages, masters, coordonnées, groupes, connecteurs', () => {
    const pages = readVsdx(vsdx());
    // La page d'arrière-plan n'est pas proposée.
    expect(pages.map((p) => p.name)).toEqual(['Processus']);
    const { nodes, edges, skipped } = pages[0].read();
    const by = Object.fromEntries(nodes.map((n) => [n.id, n]));
    // Pouces → pixels (96), origine en bas à gauche → en haut à gauche ; taille du master.
    expect(by['1']).toMatchObject({
      shape: 'rectangle',
      x: 144,
      y: 60,
      width: 96,
      height: 72,
      text: 'Saisir',
    });
    expect(by['2']).toMatchObject({
      shape: 'diamond',
      x: 120,
      y: 240,
      width: 144,
      height: 96,
      style: { hue: 'red' },
    });
    // Sous-forme d'un groupe : position dans le repère du groupe.
    expect(by['5']).toMatchObject({ shape: 'circle', x: 384, y: 576, text: 'Rond' });
    expect(by['4']).toBeUndefined();
    expect(by['7']).toMatchObject({ shape: 'netServer', text: 'Web', width: 48 });
    // Objet incorporé et connecteur non relié : ignorés.
    expect(by['6']).toBeUndefined();
    expect(skipped).toBe(2);
    expect(edges).toEqual([
      {
        id: '3',
        source: '1',
        target: '2',
        path: 'step',
        arrow: 'end',
        label: 'suite',
        dashed: true,
      },
    ]);
  });

  it('ancien format .vsd et fichier qui n’est pas un ZIP : refusés', () => {
    const vsd = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(() => readVsdx(vsd)).toThrow(expect.objectContaining({ code: 'vsd' }));
    expect(() => readVsdx(strToU8('texte'))).toThrow(expect.objectContaining({ code: 'invalid' }));
  });
});

describe('socle commun', () => {
  it('teintes du thème', () => {
    expect(nearestHue('#dae8fc')).toBe('blue');
    expect(nearestHue('#fff2cc')).toBe('yellow');
    expect(nearestHue('#f8cecc')).toBe('red');
    expect(nearestHue('#e1d5e7')).toBe('purple');
    expect(nearestHue('#ffffff')).toBeNull();
    expect(nearestHue('#808080')).toBe('gray');
    expect(nearestHue('none')).toBeNull();
  });

  it('texte HTML et noms de formes', () => {
    expect(htmlToText('<b>Bon</b>jour<br>le&nbsp;monde<div>suite</div>')).toBe(
      'Bonjour\nle monde\nsuite',
    );
    expect(shapeFromName('Start/End.12')).toBe('flowTerminator');
    expect(shapeFromName('Decision')).toBe('diamond');
    expect(shapeFromName('Inconnu')).toBeNull();
  });

  it('fusion : identifiants neufs, à droite de l’existant, côtés face à face', () => {
    const [first, ids] = mergeImported(emptyDiagram(), readDrawio(drawio)[1].read());
    expect(ids).toHaveLength(2);
    expect(first.nodes[0]).toMatchObject({ x: 32, y: 32 });
    expect(first.edges[0]).toMatchObject({
      source: ids[0],
      target: ids[1],
      sourceSide: 'bottom',
      targetSide: 'top',
    });
    const [second] = mergeImported(first, readDrawio(drawio)[1].read());
    expect(second.nodes).toHaveLength(4);
    expect(second.nodes[2].x).toBeGreaterThan(first.nodes[0].x + first.nodes[0].width);
    expect(new Set(second.nodes.map((n) => n.id)).size).toBe(4);
  });
});
