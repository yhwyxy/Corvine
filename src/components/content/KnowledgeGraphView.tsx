interface KnowledgeGraphViewProps {
  graph: unknown;
}

interface GraphNode {
  id: string;
  label: string;
}

interface GraphEdge {
  source: string;
  target: string;
}

export default function KnowledgeGraphView({ graph }: KnowledgeGraphViewProps) {
  const { nodes, edges } = normalizeGraph(graph);
  const width = 620;
  const height = 230;
  const centerX = width / 2;
  const centerY = height / 2;
  const radius = 78;
  const positioned = nodes.slice(0, 7).map((node, index, all) => {
    const angle = all.length === 1 ? 0 : (Math.PI * 2 * index) / all.length - Math.PI / 2;
    return {
      ...node,
      x: centerX + Math.cos(angle) * radius,
      y: centerY + Math.sin(angle) * radius,
    };
  });
  const positions = new Map(positioned.map((node) => [node.id, node]));

  return (
    <svg
      className="knowledge-graph-view"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="内容知识图谱"
    >
      <rect width={width} height={height} rx="8" />
      {edges.slice(0, 10).map((edge, index) => {
        const source = positions.get(edge.source);
        const target = positions.get(edge.target);

        if (!source || !target) {
          return null;
        }

        return (
          <line
            className="knowledge-graph-view__edge"
            key={`${edge.source}-${edge.target}-${index}`}
            x1={source.x}
            y1={source.y}
            x2={target.x}
            y2={target.y}
          />
        );
      })}
      {positioned.map((node, index) => (
        <g className="knowledge-graph-view__node" key={node.id}>
          <circle cx={node.x} cy={node.y} r={index === 0 ? 26 : 22} />
          <text x={node.x} y={node.y} textAnchor="middle" dominantBaseline="middle">
            {truncate(node.label, 10)}
          </text>
        </g>
      ))}
    </svg>
  );
}

function normalizeGraph(value: unknown): { nodes: GraphNode[]; edges: GraphEdge[] } {
  if (!value || typeof value !== 'object') {
    return { nodes: [], edges: [] };
  }

  const graph = value as { nodes?: unknown; edges?: unknown };
  const nodes = Array.isArray(graph.nodes)
    ? graph.nodes
        .map((node) => {
          if (!node || typeof node !== 'object') {
            return undefined;
          }

          const candidate = node as { id?: unknown; label?: unknown };
          return typeof candidate.id === 'string' && typeof candidate.label === 'string'
            ? { id: candidate.id, label: candidate.label }
            : undefined;
        })
        .filter((node): node is GraphNode => Boolean(node))
    : [];
  const edges = Array.isArray(graph.edges)
    ? graph.edges
        .map((edge) => {
          if (!edge || typeof edge !== 'object') {
            return undefined;
          }

          const candidate = edge as { source?: unknown; target?: unknown };
          return typeof candidate.source === 'string' && typeof candidate.target === 'string'
            ? { source: candidate.source, target: candidate.target }
            : undefined;
        })
        .filter((edge): edge is GraphEdge => Boolean(edge))
    : [];

  return { nodes, edges };
}

function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}
