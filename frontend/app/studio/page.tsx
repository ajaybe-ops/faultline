"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Boxes,
  CircleCheck,
  Download,
  Plus,
  RefreshCw,
  Route,
  Save,
  Workflow,
  Zap,
} from "lucide-react";
import type { Connection, EdgeChangeset, NodeChangeset } from "@xyflow/react";

import { ArchitectureCanvas } from "@/components/architecture-canvas";
import { ComponentIcon } from "@/components/component-icon";
import {
  ArchitectureInspector,
  EdgeInspector,
  NodeInspector,
} from "@/components/node-inspector";
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ErrorBlock,
  Input,
  LinkButton,
  LoadingBlock,
  PageHeader,
  Panel,
  Select,
  SimulatedBadge,
} from "@/components/ui";
import { api, type ArchitecturePayload } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  COMPONENT_TYPES,
  autoLayout,
  clientValidate,
  cloneArchitecture,
  componentMeta,
  emptyArchitecture,
  makeEdge,
  makeNode,
  type FaultEdge,
  type FaultNode,
} from "@/lib/graph";
import { useAsync } from "@/lib/hooks";
import type { Architecture, ComponentType, ValidationReport } from "@/lib/types";

function payloadOf(architecture: Architecture): ArchitecturePayload {
  return {
    name: architecture.name,
    description: architecture.description,
    nodes: architecture.nodes,
    edges: architecture.edges,
  };
}

function StudioClient() {
  const router = useRouter();
  const params = useSearchParams();
  const initialId = params.get("id");
  const exampleParam = params.get("example");
  const newParam = params.get("new");

  const list = useAsync(() => api.architectures.list(), []);
  const examples = useAsync(() => api.examples(), []);

  const [architecture, setArchitecture] = useState<Architecture | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [serverReport, setServerReport] = useState<ValidationReport | null>(null);
  const [notice, setNotice] = useState<{ tone: "green" | "red" | "amber" | "cyan"; title: string; body?: string } | null>(
    null,
  );
  const [search, setSearch] = useState("");
  const [exampleKey, setExampleKey] = useState("");
  const booted = useRef(false);

  const validation = useMemo(
    () => (architecture ? clientValidate(architecture) : null),
    [architecture],
  );

  const loadById = useCallback(
    async (id: string) => {
      setLoadingId(id);
      setSaveError(null);
      setNotice(null);
      try {
        const response = await api.architectures.get(id);
        setArchitecture(response.architecture);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setServerReport(null);
        setDirty(false);
        router.replace(`/studio?id=${response.architecture.id}`);
      } catch (error) {
        setSaveError(error);
      } finally {
        setLoadingId(null);
      }
    },
    [router],
  );

  const loadExample = useCallback(
    async (key: string) => {
      setLoadingId(`example:${key}`);
      setSaveError(null);
      setNotice(null);
      try {
        const bundle = await api.examplesOne(key);
        const draft = cloneArchitecture(bundle.architecture);
        draft.id = "";
        draft.version = 1;
        setArchitecture(draft);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setServerReport(null);
        setDirty(true);
        setExampleKey(key);
        setNotice({
          tone: "cyan",
          title: `Loaded ${bundle.name}`,
          body: "Unsaved draft. Edit the graph, then save it as a new architecture.",
        });
        router.replace("/studio?new=1");
      } catch (error) {
        setSaveError(error);
      } finally {
        setLoadingId(null);
      }
    },
    [router],
  );

  useEffect(() => {
    if (booted.current) return;
    if (exampleParam) {
      booted.current = true;
      // Bootstrap from the URL once; the loader owns its own async state updates.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void loadExample(exampleParam);
      return;
    }
    if (newParam) {
      booted.current = true;
      setArchitecture(emptyArchitecture());
      setDirty(true);
      return;
    }
    if (initialId) {
      booted.current = true;
      void loadById(initialId);
      return;
    }
    if (!list.loading && list.data) {
      booted.current = true;
      const first = list.data.items[0];
      if (first) {
        void loadById(first.id);
      } else {
        setArchitecture(emptyArchitecture());
      }
    }
  }, [exampleParam, newParam, initialId, list.loading, list.data, loadById, loadExample]);

  const touch = () => {
    setDirty(true);
    setServerReport(null);
    setNotice(null);
  };

  const updateArchitecture = (patch: Partial<Architecture>) => {
    setArchitecture((previous) => (previous ? { ...previous, ...patch } : previous));
    touch();
  };

  const updateNode = (nodeId: string, patch: Partial<Architecture["nodes"][number]>) => {
    setArchitecture((previous) =>
      previous
        ? {
            ...previous,
            nodes: previous.nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)),
          }
        : previous,
    );
    touch();
  };

  const renameNode = (nodeId: string, nextId: string): boolean => {
    if (!architecture) return false;
    if (architecture.nodes.some((node) => node.id === nextId)) return false;
    setArchitecture((previous) =>
      previous
        ? {
            ...previous,
            nodes: previous.nodes.map((node) =>
              node.id === nodeId
                ? { ...node, id: nextId }
                : node.fallback_id === nodeId
                  ? { ...node, fallback_id: nextId }
                  : node,
            ),
            edges: previous.edges.map((edge) => ({
              ...edge,
              source: edge.source === nodeId ? nextId : edge.source,
              target: edge.target === nodeId ? nextId : edge.target,
            })),
          }
        : previous,
    );
    setSelectedNodeId(nextId);
    touch();
    return true;
  };

  const removeNode = useCallback((nodeId: string) => {
    setArchitecture((previous) =>
      previous
        ? {
            ...previous,
            nodes: previous.nodes
              .filter((node) => node.id !== nodeId)
              .map((node) => (node.fallback_id === nodeId ? { ...node, fallback_id: null } : node)),
            edges: previous.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
          }
        : previous,
    );
    setSelectedNodeId((current) => (current === nodeId ? null : current));
    setDirty(true);
    setServerReport(null);
  }, []);

  const removeEdge = useCallback((edgeId: string) => {
    setArchitecture((previous) =>
      previous ? { ...previous, edges: previous.edges.filter((edge) => edge.id !== edgeId) } : previous,
    );
    setSelectedEdgeId((current) => (current === edgeId ? null : current));
    setDirty(true);
    setServerReport(null);
  }, []);

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<FaultNode>) => {
      let moved = false;
      setArchitecture((previous) => {
        if (!previous) return previous;
        let nodes = previous.nodes;
        for (const change of changes) {
          if (change.type === "position" && change.position) {
            const position = change.position;
            nodes = nodes.map((node) =>
              node.id === change.id ? { ...node, x: position.x, y: position.y } : node,
            );
            moved = true;
          }
        }
        return moved ? { ...previous, nodes } : previous;
      });
      for (const change of changes) {
        if (change.type === "select") {
          if (change.selected) {
            setSelectedNodeId(change.id);
            setSelectedEdgeId(null);
          } else {
            setSelectedNodeId((current) => (current === change.id ? null : current));
          }
        } else if (change.type === "remove") {
          removeNode(change.id);
        }
      }
      if (moved) {
        setDirty(true);
        setServerReport(null);
      }
    },
    [removeNode],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChangeset<FaultEdge>) => {
      for (const change of changes) {
        if (change.type === "select") {
          if (change.selected) {
            setSelectedEdgeId(change.id);
            setSelectedNodeId(null);
          } else {
            setSelectedEdgeId((current) => (current === change.id ? null : current));
          }
        } else if (change.type === "remove") {
          removeEdge(change.id);
        }
      }
    },
    [removeEdge],
  );

  const handleConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    setArchitecture((previous) =>
      previous
        ? { ...previous, edges: [...previous.edges, makeEdge(connection.source as string, connection.target as string)] }
        : previous,
    );
    setDirty(true);
    setServerReport(null);
    setNotice(null);
  }, []);

  const addComponent = (type: ComponentType) => {
    if (!architecture) return;
    const index = architecture.nodes.length;
    const position = {
      x: 60 + (index % 4) * 235,
      y: 70 + Math.floor(index / 4) * 130,
    };
    const node = makeNode(type, position, architecture.nodes.map((item) => item.id));
    setArchitecture({ ...architecture, nodes: [...architecture.nodes, node] });
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    touch();
  };

  const arrange = () => {
    setArchitecture((previous) => (previous ? autoLayout(previous) : previous));
    touch();
  };

  const validateOnServer = async () => {
    if (!architecture) return;
    setValidating(true);
    setSaveError(null);
    try {
      const report = await api.architectures.validate(payloadOf(architecture));
      setServerReport(report);
      setNotice({
        tone: report.valid ? "green" : "red",
        title: report.valid ? "Server validation passed" : "Server validation failed",
        body: report.valid
          ? `${report.warnings.length} warning${report.warnings.length === 1 ? "" : "s"}`
          : report.errors[0]?.message,
      });
    } catch (error) {
      setSaveError(error);
    } finally {
      setValidating(false);
    }
  };

  const persist = async (): Promise<Architecture | null> => {
    if (!architecture) return null;
    setSaving(true);
    setSaveError(null);
    try {
      const payload = payloadOf(architecture);
      const response = architecture.id
        ? await api.architectures.update(architecture.id, payload)
        : await api.architectures.create(payload);
      setArchitecture(response.architecture);
      setDirty(false);
      setServerReport(response.validation);
      list.reload();
      setNotice({
        tone: "green",
        title: "Architecture saved",
        body: `${response.architecture.name} · ${response.architecture.id}`,
      });
      router.replace(`/studio?id=${response.architecture.id}`);
      return response.architecture;
    } catch (error) {
      setSaveError(error);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const runInLab = async () => {
    if (!architecture || !validation) return;
    if (!validation.valid) {
      setNotice({
        tone: "red",
        title: "Fix validation errors first",
        body: validation.errors[0]?.message,
      });
      return;
    }
    const saved = dirty || !architecture.id ? await persist() : architecture;
    if (!saved) return;
    router.push(`/lab?architecture=${saved.id}`);
  };

  const selectedNode = architecture?.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const selectedEdge = architecture?.edges.find((edge) => edge.id === selectedEdgeId) ?? null;
  const filtered = (list.data?.items ?? []).filter((item) =>
    `${item.name} ${item.description}`.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div>
      <PageHeader
        eyebrow="Studio / Architecture"
        title="Architecture Studio"
        description="Compose the dependency graph, set the performance envelope, and configure retries, breakers, fallbacks, and failure domains. Layout and component settings round-trip with the simulation engine."
        meta={
          <>
            <SimulatedBadge />
            {architecture && (
              <>
                <Badge tone={dirty ? "amber" : "neutral"} dot>
                  {dirty ? "unsaved changes" : architecture.id ? "saved" : "draft"}
                </Badge>
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                  {architecture.nodes.length} components · {architecture.edges.length} connections
                </span>
              </>
            )}
          </>
        }
        actions={
          architecture ? (
            <>
              <Button variant="secondary" size="md" onClick={arrange}>
                <Route size={13} /> Auto-layout
              </Button>
              <Button variant="secondary" size="md" onClick={() => void persist()} disabled={saving}>
                {saving ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />}
                {saving ? "Saving…" : "Save"}
              </Button>
              <Button variant="primary" size="md" onClick={() => void runInLab()} disabled={saving}>
                <Zap size={13} /> Run in lab
              </Button>
            </>
          ) : null
        }
      />

      {Boolean(saveError) && (
        <ErrorBlock error={saveError} onRetry={() => setSaveError(null)} title="Studio error" className="mb-3" />
      )}
      {notice && (
        <Banner tone={notice.tone} title={notice.title} className="mb-3">
          {notice.body}
        </Banner>
      )}

      <div className="grid gap-3 xl:grid-cols-[250px_minmax(0,1fr)_330px]">
        <Panel
          title="Architectures"
          eyebrow={`${list.data?.total ?? 0} stored`}
          actions={
            <Button
              size="sm"
              variant="subtle"
              onClick={() => {
                setArchitecture(emptyArchitecture());
                setSelectedNodeId(null);
                setSelectedEdgeId(null);
                setDirty(true);
                setServerReport(null);
                setNotice(null);
                router.replace("/studio?new=1");
              }}
              aria-label="New architecture"
            >
              <Plus size={12} /> New
            </Button>
          }
          flush
          className="flex max-h-[calc(100vh-210px)] min-h-[420px] flex-col"
          bodyClassName="flex min-h-0 flex-1 flex-col"
        >
          <div className="border-b border-line p-2.5">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter architectures…"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.loading && !list.data && (
              <div className="p-3">
                <LoadingBlock rows={4} label="Loading architectures" />
              </div>
            )}
            {Boolean(list.error) && <ErrorBlock error={list.error} onRetry={list.reload} className="m-2.5" />}
            {!list.loading && !filtered.length && (
              <div className="px-3 py-8 text-center text-xs text-muted">
                {list.data?.items.length ? "No architectures match the filter." : "No architectures yet."}
              </div>
            )}
            <div className="divide-y divide-line/70">
              {filtered.map((item) => {
                const active = architecture?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void loadById(item.id)}
                    className={cn(
                      "block w-full px-3 py-2.5 text-left transition-colors",
                      active ? "bg-white/[0.055]" : "hover:bg-white/[0.025]",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className={cn("truncate text-xs", active ? "text-accent" : "text-ink")}>
                        {item.name}
                      </span>
                      {loadingId === item.id ? (
                        <RefreshCw size={11} className="mt-0.5 shrink-0 animate-spin text-accent" />
                      ) : item.valid ? (
                        <CircleCheck size={11} className="mt-0.5 shrink-0 text-green" />
                      ) : (
                        <Badge tone="red" className="shrink-0">
                          {item.error_count}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 font-mono text-[8.5px] uppercase tracking-[0.08em] text-faint">
                      <span>{item.node_count} nodes</span>
                      <span>·</span>
                      <span>{item.edge_count} edges</span>
                      {item.warning_count > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-amber">{item.warning_count} warn</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="border-t border-line p-2.5">
            <div className="mb-1 font-mono text-[9px] uppercase tracking-[0.12em] text-faint">
              Load shipped example
            </div>
            <div className="flex gap-1.5">
              <Select
                value={exampleKey}
                onChange={(event) => setExampleKey(event.target.value)}
                className="h-7 text-[11px]"
              >
                <option value="">Select example…</option>
                {(examples.data?.scenarios ?? []).map((scenario) => (
                  <option key={scenario.key} value={scenario.key}>
                    {scenario.name}
                  </option>
                ))}
              </Select>
              <Button
                size="sm"
                variant="secondary"
                disabled={!exampleKey || Boolean(loadingId)}
                onClick={() => exampleKey && void loadExample(exampleKey)}
                aria-label="Load example"
              >
                <Download size={12} />
              </Button>
            </div>
          </div>
        </Panel>

        <div className="panel flex min-h-[520px] flex-col rounded-[3px]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
            <div className="flex items-center gap-2">
              <Workflow size={13} className="text-accent" />
              <span className="text-xs text-ink">{architecture?.name ?? "No architecture"}</span>
              {architecture && (
                <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                  {architecture.nodes.length} nodes
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <span className="mr-1 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">add</span>
              {COMPONENT_TYPES.map((type) => {
                const meta = componentMeta(type);
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => addComponent(type)}
                    disabled={!architecture}
                    title={`Add ${meta.label}`}
                    className="flex h-7 shrink-0 items-center gap-1 rounded-[2px] border border-line2 bg-panel2 px-1.5 font-mono text-[9px] uppercase tracking-[0.06em] text-muted transition-colors hover:border-line2 hover:text-ink disabled:opacity-40"
                  >
                    <ComponentIcon type={type} size={11} />
                    <span className="hidden sm:inline">{meta.short}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="relative min-h-0 flex-1">
            {architecture ? (
              <ArchitectureCanvas
                architecture={architecture}
                criticalPath={validation?.stats.critical_path ?? []}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={selectedEdgeId}
                onNodesChange={handleNodesChange}
                onEdgesChange={handleEdgesChange}
                onConnect={handleConnect}
                onNodeClick={(id) => {
                  setSelectedNodeId(id);
                  setSelectedEdgeId(null);
                }}
                onEdgeClick={(id) => {
                  setSelectedEdgeId(id);
                  setSelectedNodeId(null);
                }}
                onPaneClick={() => {
                  setSelectedNodeId(null);
                  setSelectedEdgeId(null);
                }}
                onNodeDragStop={(id, position) => {
                  updateNode(id, { x: position.x, y: position.y });
                }}
                className="h-[calc(100vh-275px)] min-h-[440px]"
              />
            ) : (
              <EmptyState
                icon={<Boxes size={18} />}
                title="Select or create an architecture"
                description="Pick a stored architecture on the left, load a shipped example, or start a blank graph."
                action={
                  <div className="flex gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setArchitecture(emptyArchitecture());
                        setDirty(true);
                      }}
                    >
                      <Plus size={12} /> Start blank
                    </Button>
                    <LinkButton href="/lab" variant="secondary" size="sm">
                      Open lab
                    </LinkButton>
                  </div>
                }
              />
            )}
          </div>
          {architecture && (
            <div className="flex items-center justify-between border-t border-line px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
              <span>drag nodes · connect handles · delete key removes selection</span>
              <span>
                {validation?.valid ? (
                  <span className="text-green">valid</span>
                ) : (
                  <span className="text-red">{validation?.errors.length ?? 0} errors</span>
                )}
              </span>
            </div>
          )}
        </div>

        <Panel
          title="Inspector"
          eyebrow={selectedNode ? "Component" : selectedEdge ? "Connection" : "Architecture"}
          flush
          className="flex max-h-[calc(100vh-210px)] min-h-[520px] flex-col"
          bodyClassName="min-h-0 flex-1 overflow-hidden"
        >
          {architecture ? (
            selectedNode ? (
              <NodeInspector
                key={selectedNode.id}
                node={selectedNode}
                architecture={architecture}
                onChange={(patch) => updateNode(selectedNode.id, patch)}
                onRename={(nextId) => renameNode(selectedNode.id, nextId)}
                onDelete={() => removeNode(selectedNode.id)}
              />
            ) : selectedEdge ? (
              <EdgeInspector
                edge={selectedEdge}
                architecture={architecture}
                onDelete={() => removeEdge(selectedEdge.id)}
              />
            ) : (
              <ArchitectureInspector
                architecture={architecture}
                validation={validation ?? clientValidate(architecture)}
                onChange={updateArchitecture}
                onValidate={() => void validateOnServer()}
                validating={validating}
                serverReport={serverReport}
              />
            )
          ) : (
            <EmptyState
              icon={<Workflow size={18} />}
              title="Nothing selected"
              description="Choose an architecture to inspect its components and validation state."
            />
          )}
        </Panel>
      </div>
    </div>
  );
}

export default function StudioPage() {
  return (
    <Suspense
      fallback={
        <div className="p-6">
          <LoadingBlock rows={5} label="Loading architecture studio" />
        </div>
      }
    >
      <StudioClient />
    </Suspense>
  );
}
