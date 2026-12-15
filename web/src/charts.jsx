const CHART_COLORS = 6;
const color = (index) => `var(--chart-${(index % CHART_COLORS) + 1})`;

function rowsOf(data) {
  return Object.entries(data || {}).map(([label, value]) => ({
    label, value: Number(value) || 0,
  }));
}

export function StatTile({ label, value, tone = 'brand' }) {
  return (
    <div className={`stat-tile tone-${tone}`}>
      <span className="stat">{value}</span>
      <span>{label}</span>
    </div>
  );
}

export function BarList({ title, data, valueLabel = 'count' }) {
  const rows = rowsOf(data);
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <section className="panel">
      <h2>{title}</h2>
      {rows.length === 0 ? <p className="muted">No data.</p> : rows.map((row, index) => (
        <div key={row.label} className="bar-row">
          <div className="bar-label">
            <span>{row.label}</span>
            <strong>{row.value}</strong>
          </div>
          <div
            className="bar-track"
            role="img"
            aria-label={`${row.label}: ${row.value} ${valueLabel}`}
          >
            <div
              className="bar-fill"
              style={{ width: `${(row.value / max) * 100}%`, background: color(index) }}
            />
          </div>
        </div>
      ))}
    </section>
  );
}

export function Donut({ title, data }) {
  const rows = rowsOf(data);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <section className="panel">
      <h2>{title}</h2>
      {total === 0 ? <p className="muted">No data.</p> : (
        <div className="donut-wrap">
          <svg
            viewBox="0 0 100 100"
            className="donut"
            role="img"
            aria-label={`${title}: ${rows.map((row) => `${row.label} ${row.value}`).join(', ')}`}
          >
            <circle
              cx="50" cy="50" r={radius} fill="none"
              stroke="var(--cds-layer-accent)" strokeWidth="12"
            />
            {rows.map((row, index) => {
              const length = (row.value / total) * circumference;
              const segment = (
                <circle
                  key={row.label}
                  cx="50" cy="50" r={radius} fill="none"
                  stroke={color(index)} strokeWidth="12"
                  strokeDasharray={`${length} ${circumference - length}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 50 50)"
                />
              );
              offset += length;
              return segment;
            })}
          </svg>
          <ul className="donut-legend">
            {rows.map((row, index) => (
              <li key={row.label}>
                <span className="swatch" style={{ background: color(index) }} />
                {row.label} <strong>{row.value}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
