function runtime() {
    return globalThis.InfiniteCanvasRuntime;
}

function getAntd() {
    return runtime().antd;
}

function h(type, props, ...children) {
    return runtime().React.createElement(type, props, ...children);
}

function useState(...args) {
    return runtime().React.useState(...args);
}

function useEffect(...args) {
    return runtime().React.useEffect(...args);
}

function icon(name) {
    const Icon = runtime()?.lucide?.[name];
    return Icon ? h(Icon, { className: "size-4" }) : "•";
}

function gatewayBase(host) {
    return String(host.gatewayUrl || "").replace(/\/+$/, "");
}

function unwrap(payload) {
    return payload?.data ?? payload;
}

function absolute(base, url) {
    if (!url) return "";
    try {
        return new URL(url, base + "/").href;
    } catch {
        return url;
    }
}

function wait(ms, signal) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
    });
}

const BACKDROP_OPTIONS = [
    { value: "Auto", label: "自动识别（推荐）" },
    { value: "Green screen", label: "绿幕" },
    { value: "Blue screen", label: "蓝幕" },
    { value: "Black (fire / glow / sparks)", label: "黑底（火焰 / 光效）" },
    { value: "White (smoke / ink / dust)", label: "白底（烟雾 / 水墨）" },
    { value: "Custom colour", label: "自定义颜色" },
];

const FORMAT_OPTIONS = [
    { value: "WebM VP9 alpha (web)", label: "WebM VP9 透明（画布 / 网页直接可用）" },
    { value: "ProRes 4444 (.mov) - Premiere/AE/Resolve", label: "ProRes 4444 .mov（剪辑软件）" },
    { value: "ProRes 4444 + PNG sequence", label: "ProRes 4444 + RGBA PNG 序列" },
    { value: "PNG sequence (RGBA)", label: "RGBA PNG 序列" },
    { value: "QuickTime Animation (.mov, lossless)", label: "QuickTime Animation .mov（无损）" },
];

const DEFAULT_PARAMS = {
    backdrop: "Auto",
    custom_color: "#00B140",
    output_format: "WebM VP9 alpha (web)",
    screen_gain: 1.0,
    clip_black: 0.03,
    clip_white: 0.95,
    despill: 1.0,
    temporal: 0.5,
    edge_solve: true,
    edge_detail: 2,
    despeckle: 8,
    fill_holes: 0,
    screen_balance: 0.0,
    plate_fix: 1.0,
    shadows: "Keep",
    choke: 0.0,
    softness: 0.0,
    edge_extend: true,
};

let lastParams = { ...DEFAULT_PARAMS };

function AutoKeyDialog({ host, payload, open, close }) {
    const { Button, Modal, Select, Slider, Input, Switch } = getAntd();
    const Scissors = runtime()?.lucide?.Scissors;
    const nodeId = payload?.nodeId || "";
    const node = host.getNode(nodeId);
    const theme = host.theme;
    const [params, setParams] = useState(() => ({ ...lastParams }));
    const [advanced, setAdvanced] = useState(false);
    useEffect(() => {
        if (open) setParams({ ...lastParams });
    }, [open, nodeId]);
    if (!node) return null;

    const set = (key, value) => setParams((prev) => ({ ...prev, [key]: value }));
    const hasVideo = Boolean(node.metadata?.content);
    const labelStyle = { color: theme.node.muted, fontSize: 12, marginBottom: 6, display: "block" };
    const rowStyle = { color: theme.node.text, fontSize: 12 };
    const sliderRow = (key, label, min, max, step, tip) => h("div", { style: { marginBottom: 10 }, key },
        h("div", { style: { display: "flex", justifyContent: "space-between", ...labelStyle } },
            h("span", null, label),
            h("span", { style: { color: theme.node.text } }, String(params[key]))
        ),
        h(Slider, {
            min, max, step, value: params[key],
            onChange: (v) => set(key, v),
            tooltip: { formatter: (v) => tip ? `${v} · ${tip}` : String(v) },
        })
    );

    const run = () => {
        lastParams = { ...params };
        close();
        void runAutoKey(node, host, params);
    };

    const children = [
        h("div", { className: "overflow-hidden rounded-2xl border bg-black", style: { borderColor: theme.node.stroke }, key: "preview" },
            hasVideo
                ? h("video", { src: node.metadata.content, controls: true, playsInline: true, className: "max-h-[220px] w-full bg-black object-contain" })
                : h("div", { className: "flex h-32 items-center justify-center text-xs", style: { color: theme.node.muted } }, "源视频还没有内容")
        ),
        h("div", { key: "backdrop" },
            h("span", { style: labelStyle }, "背景类型"),
            h(Select, { style: { width: "100%" }, value: params.backdrop, options: BACKDROP_OPTIONS, onChange: (v) => set("backdrop", v) }),
            params.backdrop === "Custom colour"
                ? h("div", { className: "mt-2 flex items-center gap-2", style: rowStyle },
                    h("span", null, "背景色"),
                    h(Input, { type: "color", style: { width: 72 }, value: params.custom_color, onChange: (e) => set("custom_color", e.target.value) }),
                    h(Input, { style: { width: 120 }, value: params.custom_color, onChange: (e) => set("custom_color", e.target.value) })
                )
                : null
        ),
        h("div", { key: "format" },
            h("span", { style: labelStyle }, "输出格式"),
            h(Select, { style: { width: "100%" }, value: params.output_format, options: FORMAT_OPTIONS, onChange: (v) => set("output_format", v) })
        ),
        sliderRow("screen_gain", "抠像强度（残留背景雾时调高）", 0.5, 2.0, 0.05, "主强度"),
        sliderRow("clip_black", "去雾阈值（清除残留薄雾）", 0, 0.5, 0.005),
        sliderRow("clip_white", "实心阈值（主体出现小洞时调低）", 0.5, 1.0, 0.005),
        sliderRow("despill", "去边缘溢色", 0, 1.0, 0.05),
        sliderRow("temporal", "帧间平滑（减少边缘闪烁）", 0, 1.0, 0.05),
        h("div", { className: "flex items-center justify-between", style: rowStyle, key: "edge_solve" },
            h("span", null, "边缘解算（改善运动模糊 / 抗锯齿边缘）"),
            h(Switch, { checked: params.edge_solve, onChange: (v) => set("edge_solve", v) })
        ),
        h("div", { key: "adv-toggle" },
            h(Button, { type: "link", size: "small", style: { paddingLeft: 0 }, onClick: () => setAdvanced((v) => !v) },
                advanced ? "收起高级参数" : "展开高级参数")
        ),
    ];

    if (advanced) {
        children.push(
            h("div", { className: "rounded-xl border p-3", style: { borderColor: theme.node.stroke }, key: "advanced" },
                sliderRow("screen_balance", "边缘柔和度", 0, 1.0, 0.05),
                sliderRow("plate_fix", "背景不均匀补偿", 0, 1.0, 0.05),
                sliderRow("despeckle", "去孤立噪点（像素面积）", 0, 200, 1),
                sliderRow("edge_detail", "边缘细化半径", 0, 8, 1),
                sliderRow("fill_holes", "补洞半径（主体出现黑洞时）", 0, 16, 1),
                sliderRow("choke", "收缩/扩张遮罩", -4, 4, 0.25),
                sliderRow("softness", "边缘羽化", 0, 4, 0.25),
                h("div", { className: "mb-2" },
                    h("span", { style: labelStyle }, "背景阴影"),
                    h(Select, {
                        style: { width: "100%" },
                        value: params.shadows,
                        options: [
                            { value: "Keep", label: "保留为柔和透明阴影" },
                            { value: "Remove", label: "移除阴影" },
                        ],
                        onChange: (v) => set("shadows", v),
                    })
                ),
                h("div", { className: "flex items-center justify-between", style: rowStyle },
                    h("span", null, "边缘颜色延伸（防黑边）"),
                    h(Switch, { checked: params.edge_extend, onChange: (v) => set("edge_extend", v) })
                )
            )
        );
    }

    children.push(
        h("div", { style: { borderTop: `1px solid ${theme.node.stroke}`, margin: "8px 0" }, key: "divider" }),
        h("div", { className: "flex justify-end gap-2", key: "footer" },
            h(Button, { onClick: close }, "取消"),
            h(Button, { type: "primary", disabled: !hasVideo, onClick: run }, "开始抠图")
        )
    );

    return h(Modal, {
        open: open && Boolean(node),
        onCancel: close,
        footer: null,
        width: 560,
        centered: true,
        destroyOnHidden: true,
        transitionName: "",
        maskTransitionName: "",
        title: h("span", { className: "flex items-center gap-2" }, Scissors ? h(Scissors, { className: "size-4" }) : null, "视频自动抠图"),
    }, h("div", { className: "space-y-3", style: { color: theme.node.text } }, ...children));
}

async function createTask(host, source, params, signal) {
    const response = await fetch(source, { signal });
    if (!response.ok) throw new Error(`读取源视频失败：HTTP ${response.status}`);
    const blob = await response.blob();
    const form = new FormData();
    form.append("video", blob, "source.mp4");
    for (const [key, value] of Object.entries(params)) {
        form.append(key, String(value));
    }
    const result = await fetch(`${gatewayBase(host)}/v1/videos/auto-key`, {
        method: "POST",
        headers: { Authorization: "Bearer local" },
        body: form,
        signal,
    });
    if (!result.ok) {
        const text = await result.text().catch(() => "");
        throw new Error(text || `HTTP ${result.status}`);
    }
    const task = unwrap(await result.json());
    if (!task?.id) throw new Error("自动抠图任务没有返回任务 ID");
    return String(task.id);
}

function resultUrl(video) {
    return [video?.video_url, video?.result_url, video?.url, video?.content?.video_url, video?.content?.url]
        .find((url) => typeof url === "string" && url);
}

async function waitForVideoTask(host, taskId, signal) {
    const base = gatewayBase(host);
    for (;;) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const response = await fetch(`${base}/v1/videos/${encodeURIComponent(taskId)}?_=${Date.now()}`, {
            headers: { Authorization: "Bearer local" },
            signal,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const video = unwrap(await response.json());
        const url = resultUrl(video);
        if (url) return { url: absolute(base, url) };
        if (video?.status === "completed") {
            const content = await fetch(`${base}/v1/videos/${encodeURIComponent(taskId)}/content`, {
                headers: { Authorization: "Bearer local" },
                signal,
            });
            if (!content.ok) throw new Error(`HTTP ${content.status}`);
            return { blob: await content.blob() };
        }
        if (video?.status === "failed" || video?.status === "cancelled") {
            throw new Error(video?.error?.message || video?.error || "自动抠图任务失败");
        }
        await wait(2000, signal);
    }
}

function fitWithin(width, height, maxWidth, maxHeight) {
    const w = Math.max(1, Number(width) || 420);
    const h = Math.max(1, Number(height) || 420);
    const scale = Math.min(1, maxWidth / w, maxHeight / h);
    return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

async function runAutoKey(node, host, params) {
    if (node?.type !== "video" || !node.metadata?.content) {
        host.notify("error", "请先选中一个有视频内容的卡片");
        return;
    }
    const size = fitWithin(node.metadata?.naturalWidth || node.width, node.metadata?.naturalHeight || node.height, 420, 420);
    const childId = `video-auto-key-${crypto.randomUUID()}`;
    host.addNode({
        id: childId,
        type: "video",
        title: "自动抠图",
        position: { x: node.position.x + node.width + 96, y: node.position.y },
        width: size.width,
        height: size.height,
        metadata: { status: "loading" },
    });
    host.applyOps([
        { type: "connect_nodes", fromNodeId: node.id, toNodeId: childId },
        { type: "select_nodes", ids: [childId] },
    ]);
    host.openPanel(childId);
    const job = host.jobs.start({ nodeId: childId, sourceNodeId: node.id });
    try {
        const taskId = await createTask(host, node.metadata.content, params, job.signal);
        host.updateMetadata(childId, {
            videoTaskId: taskId,
            videoTaskProvider: "openai",
            model: "h3-transparent-video",
            params: { backdrop: params.backdrop, output_format: params.output_format },
        });
        const result = await waitForVideoTask(host, taskId, job.signal);
        const file = await host.uploadMedia(result.blob || result.url, "video");
        const outputSize = fitWithin(file.width || size.width, file.height || size.height, 420, 420);
        host.updateNode(childId, { width: outputSize.width, height: outputSize.height });
        host.updateMetadata(childId, {
            content: file.url,
            storageKey: file.storageKey,
            status: "success",
            naturalWidth: file.width,
            naturalHeight: file.height,
            bytes: file.bytes,
            mimeType: file.mimeType || "video/webm",
            durationMs: file.durationMs,
            prompt: node.metadata?.prompt,
            model: "h3-transparent-video",
            previewUrl: void 0,
            previewMime: void 0,
            previewStep: void 0,
            previewTotal: void 0,
        });
    } catch (error) {
        if (job.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        host.updateMetadata(childId, { status: "error", errorDetails: message });
        host.notify("error", message);
    } finally {
        job.finish();
    }
}

export const id = "video-auto-key";
export const name = "视频自动抠图";
export const version = "1.0.3";
export const inject = ["canvas"];

export function apply(ctx) {
    ctx.effect(() => ctx.canvas.dialogs.register({
        id: "video-auto-key.configure",
        Component: AutoKeyDialog,
        keepOnClose: true,
    }));
    ctx.effect(() => ctx.canvas.actions.register({
        id: "video-auto-key.run",
        title: "自动抠图",
        label: "自动抠图",
        icon: icon("Scissors"),
        toolbarOrder: 12,
        when: (node) => node?.type === "video" && Boolean(node.metadata?.content),
        run: ({ node, host }) => {
            void (async () => {
                try {
                    const response = await fetch(`${gatewayBase(host)}/v1/videos/auto-key/ready`, {
                        headers: { Authorization: "Bearer local" },
                    });
                    const data = unwrap(await response.json());
                    if (!response.ok || !data?.ok) {
                        const missing = Array.isArray(data?.missing) ? data.missing.join("、") : "ComfyUI 未就绪";
                        host.notify("error", `缺少依赖节点（${missing}），请在资源中心安装 H3 Transparent Video - SatoDive 并重启 ComfyUI`);
                        return;
                    }
                    host.openDialog("video-auto-key.configure", { nodeId: node.id });
                } catch (error) {
                    host.notify("error", `依赖检查失败：${error instanceof Error ? error.message : String(error)}`);
                }
            })();
        },
    }));
}
