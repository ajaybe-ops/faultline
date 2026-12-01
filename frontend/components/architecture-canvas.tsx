"use client";

import { useMemo } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type NodeChangeset,
  type NodeTypes,
} from "@xyflow/react";

import { FaultNodeCard } from "./fault-node";
import { cn } from "@/lib/cn";
import {
  componentMeta,
  toFlowEdges,
  toFlowNodes,
  type FaultEdge,
  type FaultNode,
  type FlowNodeData,
} from "@/lib/graph";
import type { Architecture, NodeSummary, PropagationEdge } from "@/lib/types";

const NODE_TYPES = { faultline: FaultNodeCard } as unknown as NodeTypes;

export function ArchitectureCanvas({
  architecture,
  summary,
  propagation,
  criticalPath = [],
  selectedNodeId,
  selectedEdgeId,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onNodeClick,
  onEdgeClick,
  onPaneClick,
  onNodeDragStop,
  readOnly = false,
  className,
  fitView = true,
}: {
  architecture: Architecture;
  summary?: Record<string, NodeSummary>;
  propagation?: PropagationEdge[];
  criticalPath?: string[];
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  onNodesChange?: (changes: NodeChangeset<FaultNode>) => void;
  onEdgesChange?: (changes: EdgeChangeset<FaultEdge>) => void;
  onConnect?: (connection: Connection) => void;
  onNodeClick?: (nodeId: string) => void;
  onEdgeClick?: (edgeId: string) => void;
  onPaneClick?: () => void;
  onNodeDragStop?: (nodeId: string, position: { x: number; y: number }) => void;
  readOnly?: boolean;
  className?: string;
  fitView?: boolean;
}) {
  const nodes = useMemo(() => {
    const base = toFlowNodes(architecture, summary, criticalPath);
    return base.map((node) => ({
      ...node,
      selected: node.id === selectedNodeId,
      draggable: !readOnly,
    }));
  }, [architecture, summary, criticalPath, selectedNodeId, readOnly]);

  const edges = useMemo(() => {
    const base = toFlowEdges(architecture, propagation);
    return base.map((edge) => ({
      ...edge,
      selected: edge.id === selectedEdgeId,
      selectable: true,
    }));
  }, [architecture, propagation, selectedEdgeId]);

  const validConnection = (connection: Connection | Edge) => {
    if (!connection.source || !connection.target) return false;
    if (connection.source === connection.target) return false;
    return !architecture.edges.some(
      (edge) => edge.source === connection.source && edge.target === connection.target,
    );
  };

  return (
    <div className={cn("relative h-full w-full", className)}>
      <svg width="0" height="0" className="absolute">
        <defs>
          <marker
            id="faultline-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#3A4350" />
          </marker>
        </defs>
      </svg>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={(_, node) => onNodeClick?.(node.id)}
        onEdgeClick={(_, edge) => onEdgeClick?.(edge.id)}
        onPaneClick={onPaneClick}
        onNodeDragStop={(_, node) => onNodeDragStop?.(node.id, node.position)}
        isValidConnection={validConnection}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable
        deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
        fitView={fitView}
        fitViewOptions={{ padding: 0.22, maxZoom: 1.1 }}
        minZoom={0.25}
        maxZoom={1.6}
        proOptions={{ hideAttribution: false }}
        defaultEdgeOptions={{ type: "smoothstep" }}
        className="bg-[#08090b]"
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#1c222b" />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          nodeColor={(node) => {
            const data = node.data as FlowNodeData;
            return componentMeta(data.spec.type).color;
          }}
          nodeStrokeWidth={2}
          maskColor="rgba(8,9,11,0.72)"
        />
      </ReactFlow>
    </div>
  );
}
