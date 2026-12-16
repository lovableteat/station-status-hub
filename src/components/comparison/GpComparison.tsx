/** The engine embeds one or more old/new blocks in the translated detail. Keep all other text verbatim. */
export function GpComparison({ detail }: { detail: string }) {
  return <div className="comparison-tool-detail">{detail.split(/\r?\n\r?\n/).map((block, index) => {
    const [title, header, ...body] = block.split(/\r?\n/);
    if (header !== "項目｜舊版｜新版" || !body.length) return <p key={index}>{block}</p>;
    const rows = body.map(line => line.split("｜"));
    return <section className="rp-gp" key={index}>
      <table><caption>{title}</caption><thead><tr>{header.split("｜").map(cell => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
        <tbody>{rows.map((cells, i) => cells.length === 3 && <tr key={i}><th scope="row">{cells[0]}</th><td>{cells[1]}</td><td>{cells[2]}</td></tr>)}</tbody>
      </table>
      {rows.map((cells, i) => cells.length !== 3 && <p className="ac-muted" key={i}>{cells.join("｜")}</p>)}
    </section>;
  })}</div>;
}
