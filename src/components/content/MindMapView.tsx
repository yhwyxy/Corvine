interface MindMapViewProps {
  root: unknown;
}

interface MindMapNode {
  title: string;
  children: MindMapNode[];
}

export default function MindMapView({ root }: MindMapViewProps) {
  const node = normalizeNode(root) ?? { title: 'Mind map', children: [] };
  const children = node.children.slice(0, 4);
  const width = 620;
  const height = 210;
  const centerX = 170;
  const centerY = 105;

  return (
    <svg className="mind-map-view" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="内容脑图">
      <rect width={width} height={height} rx="8" />
      <g className="mind-map-view__root">
        <circle cx={centerX} cy={centerY} r="38" />
        <text x={centerX} y={centerY} textAnchor="middle" dominantBaseline="middle">
          {truncate(node.title, 14)}
        </text>
      </g>
      {children.map((child, index) => {
        const x = 370 + (index % 2) * 160;
        const y = 52 + Math.floor(index / 2) * 104;

        return (
          <g className="mind-map-view__child" key={`${child.title}-${index}`}>
            <path d={`M ${centerX + 42} ${centerY} C 260 ${centerY}, 285 ${y}, ${x - 54} ${y}`} />
            <rect x={x - 54} y={y - 20} width="108" height="40" rx="8" />
            <text x={x} y={y} textAnchor="middle" dominantBaseline="middle">
              {truncate(child.title, 12)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function normalizeNode(value: unknown): MindMapNode | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const node = value as { title?: unknown; children?: unknown };
  if (typeof node.title !== 'string') {
    return undefined;
  }

  return {
    title: node.title,
    children: Array.isArray(node.children)
      ? node.children.map(normalizeNode).filter((child): child is MindMapNode => Boolean(child))
      : [],
  };
}

function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}
