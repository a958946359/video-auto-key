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

function useRef(...args) {
    return runtime().React.useRef(...args);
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

function analyzeMaskPixels(w, h, pixels) {
    const total = w * h;
    const painted = new Uint8Array(total);
    const borderReach = new Uint8Array(total);
    let any = false;
    for (let p = 0, i = 3; p < total; p += 1, i += 4) {
        if (pixels[i] >= 32) {
            painted[p] = 1;
            any = true;
        }
    }
    if (!any) return { any: false, painted, borderReach, hasInner: false };
    // 从画布四边对未涂抹区域做泛洪：能到达的是外部，不能到达的封闭区域是内部。
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    const push = (idx) => {
        if (idx < 0 || idx >= total || painted[idx] || borderReach[idx]) return;
        borderReach[idx] = 1;
        queue[tail++] = idx;
    };
    for (let x = 0; x < w; x += 1) {
        push(x);
        push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y += 1) {
        push(y * w);
        push(y * w + w - 1);
    }
    while (head < tail) {
        const idx = queue[head++];
        const x = idx % w;
        const y = (idx - x) / w;
        if (x > 0) push(idx - 1);
        if (x < w - 1) push(idx + 1);
        if (y > 0) push(idx - w);
        if (y < h - 1) push(idx + w);
    }
    let hasInner = false;
    for (let p = 0; p < total; p += 1) {
        if (!painted[p] && !borderReach[p]) {
            hasInner = true;
            break;
        }
    }
    return { any: true, painted, borderReach, hasInner };
}

function exportAutoMaskValue(layer, p, pixels, analysis) {
    const alpha = pixels[p * 4 + 3];
    if (layer === "keep") {
        // keep_mask：白=强制不透明。封闭轮廓内部自动补满；外部未涂抹保持透明。
        if (analysis.painted[p]) return alpha >= 16 ? alpha : 0;
        return analysis.borderReach[p] ? 0 : 255;
    }
    if (analysis.hasInner) {
        // garbage_mask：节点语义白=允许保留、黑=强制清除。画板红色=清除。
        // 画出封闭轮廓时自动填充外部并清除：只有轮廓内部未被涂到的区域保持允许保留。
        return (!analysis.painted[p] && !analysis.borderReach[p]) ? 255 : 0;
    }
    // 未形成封闭区域时沿用普通画笔：只清除红色涂抹处，其余保持不动。
    return alpha >= 16 ? 255 - alpha : 255;
}

function renderMaskPreview(canvas, w, h, rawPixels, layer, rgb, analysis) {
    const ctx = canvas.getContext("2d");
    if (!analysis.any) {
        ctx.clearRect(0, 0, w, h);
        return;
    }
    const total = w * h;
    const out = new ImageData(w, h);
    for (let p = 0; p < total; p += 1) {
        const i = p * 4;
        if (layer === "keep") {
            if (analysis.painted[p]) {
                out.data[i] = rawPixels[i];
                out.data[i + 1] = rawPixels[i + 1];
                out.data[i + 2] = rawPixels[i + 2];
                out.data[i + 3] = rawPixels[i + 3];
            } else if (!analysis.borderReach[p]) {
                // 实时显示：封闭轮廓内部补满不透明保留色。
                out.data[i] = rgb[0];
                out.data[i + 1] = rgb[1];
                out.data[i + 2] = rgb[2];
                out.data[i + 3] = 255;
            }
        } else if (analysis.hasInner) {
            // 实时显示：封闭轮廓外部填满清除色并清除，只有圈内透明（保留）。
            if (!(!analysis.painted[p] && !analysis.borderReach[p])) {
                out.data[i] = rgb[0];
                out.data[i + 1] = rgb[1];
                out.data[i + 2] = rgb[2];
                out.data[i + 3] = 255;
            }
        } else {
            out.data[i] = rawPixels[i];
            out.data[i + 1] = rawPixels[i + 1];
            out.data[i + 2] = rawPixels[i + 2];
            out.data[i + 3] = rawPixels[i + 3];
        }
    }
    ctx.putImageData(out, 0, 0);
}

function MaskPainter({ layer, theme, src, frameTime, initialMask, onApply, onCancel }) {
    const { Button, Slider } = getAntd();
    const baseRef = useRef(null);
    const paintRef = useRef(null);
    const rawRef = useRef(null);
    const rawReadyRef = useRef(false);
    const drawingRef = useRef(false);
    const lastRef = useRef(null);
    const toolsRef = useRef({ brush: 36, erase: false });
    const [brush, setBrush] = useState(36);
    const [erase, setErase] = useState(false);
    const [status, setStatus] = useState("loading");
    const [error, setError] = useState("");
    const [cursor, setCursor] = useState({ visible: false, left: 0, top: 0, scale: 1 });
    toolsRef.current.brush = brush;
    toolsRef.current.erase = erase;
    const rgb = layer === "keep" ? [34, 197, 94] : [239, 68, 68];
    const color = layer === "keep" ? "#22c55e" : "#ef4444";

    useEffect(() => {
        let cancelled = false;
        let done = false;
        const base = baseRef.current;
        const paint = paintRef.current;
        if (!base || !paint) return;
        setStatus("loading");
        setError("");
        rawReadyRef.current = false;
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        let released = false;
        const release = () => {
            if (released) return;
            released = true;
            try {
                video.removeAttribute("src");
                video.load();
            } catch (e) {
                /* ignore */
            }
        };
        const fail = (message) => {
            if (cancelled || done) return;
            done = true;
            release();
            setStatus("error");
            setError(message);
        };
        const timer = setTimeout(() => {
            if (!cancelled && !done) fail("读取视频画面超时");
        }, 15000);
        const restoreInitial = () => {
            if (cancelled) return;
            if (!initialMask) {
                setStatus("ready");
                return;
            }
            const img = new Image();
            img.onload = () => {
                if (cancelled) return;
                try {
                    const w = base.width;
                    const h = base.height;
                    const tmp = document.createElement("canvas");
                    tmp.width = w;
                    tmp.height = h;
                    const tctx = tmp.getContext("2d", { willReadFrequently: true });
                    tctx.drawImage(img, 0, 0, w, h);
                    const data = tctx.getImageData(0, 0, w, h).data;
                    const pctx = paint.getContext("2d");
                    const out = pctx.createImageData(w, h);
                    for (let i = 0; i < data.length; i += 4) {
                        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                        const painted = layer === "keep" ? lum >= 128 : lum < 128;
                        if (painted && data[i + 3] >= 100) {
                            out.data[i] = rgb[0];
                            out.data[i + 1] = rgb[1];
                            out.data[i + 2] = rgb[2];
                            out.data[i + 3] = 255;
                        }
                    }
                    pctx.putImageData(out, 0, 0);
                } catch (e) {
                    console.error("[video-auto-key] restore mask failed", e);
                }
                setStatus("ready");
            };
            img.onerror = () => {
                if (!cancelled) setStatus("ready");
            };
            img.src = initialMask;
        };
        const drawFrame = () => {
            if (cancelled || done) return;
            const w = video.videoWidth;
            const h = video.videoHeight;
            if (!w || !h) {
                fail("无法读取视频分辨率");
                return;
            }
            try {
                base.width = w;
                base.height = h;
                paint.width = w;
                paint.height = h;
                base.getContext("2d").drawImage(video, 0, 0, w, h);
            } catch (e) {
                fail("无法绘制源视频画面：" + (e instanceof Error ? e.message : String(e)));
                return;
            }
            done = true;
            clearTimeout(timer);
            release();
            restoreInitial();
        };
        video.addEventListener("loadedmetadata", () => {
            if (cancelled || done) return;
            const duration = Number.isFinite(video.duration) ? video.duration : 0;
            const limit = Math.max(0, duration - 0.05);
            const target = Math.max(0, Math.min(Number(frameTime) || 0, limit));
            if (target > 0.01) {
                video.addEventListener("seeked", drawFrame, { once: true });
                try {
                    video.currentTime = target;
                } catch (e) {
                    drawFrame();
                }
            } else if (video.readyState >= 2) {
                drawFrame();
            } else {
                video.addEventListener("loadeddata", drawFrame, { once: true });
            }
        }, { once: true });
        video.addEventListener("error", () => fail("读取源视频画面失败（网络或跨域限制）"), { once: true });
        video.src = src;
        try {
            video.load();
        } catch (e) {
            /* ignore */
        }
        return () => {
            cancelled = true;
            clearTimeout(timer);
            release();
        };
    }, [src, layer, initialMask, frameTime]);

    const posFromEvent = (e) => {
        const canvas = paintRef.current;
        const rect = canvas.getBoundingClientRect();
        const sx = rect.width > 0 ? canvas.width / rect.width : 1;
        const sy = rect.height > 0 ? canvas.height / rect.height : 1;
        return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
    };
    const ensureRawCanvas = () => {
        const paint = paintRef.current;
        if (!paint || !paint.width || !paint.height) return null;
        let raw = rawRef.current;
        if (!raw) {
            raw = document.createElement("canvas");
            rawRef.current = raw;
        }
        if (raw.width !== paint.width) raw.width = paint.width;
        if (raw.height !== paint.height) raw.height = paint.height;
        if (!rawReadyRef.current) {
            // 原始笔画单独保存，自动填充只改变显示/导出，不污染后续画笔和橡皮擦。
            const ctx = raw.getContext("2d");
            ctx.clearRect(0, 0, raw.width, raw.height);
            ctx.drawImage(paint, 0, 0);
            rawReadyRef.current = true;
        }
        return raw;
    };
    const refreshPreview = () => {
        const paint = paintRef.current;
        const raw = ensureRawCanvas();
        if (!paint || !raw || !paint.width) return;
        const w = paint.width;
        const h = paint.height;
        const rawPixels = raw.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
        const analysis = analyzeMaskPixels(w, h, rawPixels);
        renderMaskPreview(paint, w, h, rawPixels, layer, rgb, analysis);
    };
    const stroke = (from, to) => {
        const canvas = paintRef.current;
        if (!canvas) return;
        const raw = ensureRawCanvas();
        if (!raw) return;
        const tools = toolsRef.current;
        const size = Math.max(1, Number(tools.brush) || 1);
        for (const target of [raw, canvas]) {
            const ctx = target.getContext("2d");
            ctx.save();
            ctx.globalCompositeOperation = tools.erase ? "destination-out" : "source-over";
            ctx.fillStyle = tools.erase ? "#000000" : color;
            ctx.strokeStyle = ctx.fillStyle;
            ctx.lineWidth = size;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.beginPath();
            ctx.arc(to.x, to.y, size / 2, 0, Math.PI * 2);
            ctx.fill();
            if (from) {
                ctx.beginPath();
                ctx.moveTo(from.x, from.y);
                ctx.lineTo(to.x, to.y);
                ctx.stroke();
            }
            ctx.restore();
        }
    };
    const updateCursor = (e) => {
        const canvas = paintRef.current;
        if (!canvas || !canvas.width) return;
        const rect = canvas.getBoundingClientRect();
        const scale = rect.width > 0 ? rect.width / canvas.width : 1;
        setCursor({ visible: true, left: e.clientX - rect.left, top: e.clientY - rect.top, scale });
    };
    const hideCursor = () => {
        setCursor((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    };
    const onPointerDown = (e) => {
        if (status !== "ready") return;
        e.preventDefault();
        updateCursor(e);
        const canvas = paintRef.current;
        try {
            canvas.setPointerCapture(e.pointerId);
        } catch (err) {
            /* ignore */
        }
        drawingRef.current = true;
        const p = posFromEvent(e);
        lastRef.current = p;
        stroke(null, p);
    };
    const onPointerMove = (e) => {
        updateCursor(e);
        if (!drawingRef.current) return;
        e.preventDefault();
        const p = posFromEvent(e);
        stroke(lastRef.current, p);
        lastRef.current = p;
    };
    const onPointerUp = (e) => {
        if (!drawingRef.current) return;
        drawingRef.current = false;
        lastRef.current = null;
        try {
            paintRef.current.releasePointerCapture(e.pointerId);
        } catch (err) {
            /* ignore */
        }
        refreshPreview();
    };
    const clearAll = () => {
        const c = paintRef.current;
        if (c) c.getContext("2d").clearRect(0, 0, c.width, c.height);
        const raw = rawRef.current;
        if (raw) {
            raw.getContext("2d").clearRect(0, 0, raw.width, raw.height);
            rawReadyRef.current = true;
        } else {
            rawReadyRef.current = false;
        }
    };
    const apply = () => {
        const paint = paintRef.current;
        if (!paint || !paint.width) {
            onApply(layer, null);
            return;
        }
        const w = paint.width;
        const h = paint.height;
        const raw = rawReadyRef.current && rawRef.current ? rawRef.current : ensureRawCanvas();
        if (!raw) {
            onApply(layer, null);
            return;
        }
        const pixels = raw.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
        const total = w * h;
        const painted = new Uint8Array(total);
        const borderReach = new Uint8Array(total);
        let any = false;
        for (let p = 0, i = 3; p < total; p += 1, i += 4) {
            if (pixels[i] >= 32) {
                painted[p] = 1;
                any = true;
            }
        }
        if (!any) {
            onApply(layer, null);
            return;
        }
        // 从画布四边对未涂抹区域做泛洪：能到达的是外部，不能到达的封闭区域是内部。
        const queue = new Int32Array(total);
        let head = 0;
        let tail = 0;
        const push = (idx) => {
            if (idx < 0 || idx >= total || painted[idx] || borderReach[idx]) return;
            borderReach[idx] = 1;
            queue[tail++] = idx;
        };
        for (let x = 0; x < w; x += 1) {
            push(x);
            push((h - 1) * w + x);
        }
        for (let y = 0; y < h; y += 1) {
            push(y * w);
            push(y * w + w - 1);
        }
        while (head < tail) {
            const idx = queue[head++];
            const x = idx % w;
            const y = (idx - x) / w;
            if (x > 0) push(idx - 1);
            if (x < w - 1) push(idx + 1);
            if (y > 0) push(idx - w);
            if (y < h - 1) push(idx + w);
        }
        let hasInner = false;
        for (let p = 0; p < total; p += 1) {
            if (!painted[p] && !borderReach[p]) {
                hasInner = true;
                break;
            }
        }
        const out = new ImageData(w, h);
        for (let p = 0, i = 0; p < total; p += 1, i += 4) {
            const alpha = pixels[i + 3];
            let v;
            if (layer === "keep") {
                // keep_mask：白=强制不透明。封闭轮廓内部自动补满；外部未涂抹保持透明。
                if (painted[p]) v = alpha >= 16 ? alpha : 0;
                else v = borderReach[p] ? 0 : 255;
            } else if (hasInner) {
                // garbage_mask：节点语义白=允许保留、黑=强制清除。画板红色=清除。
                // 画出封闭轮廓时自动填充外部并清除：只有轮廓内部未被涂到的区域保持允许保留。
                v = (!painted[p] && !borderReach[p]) ? 255 : 0;
            } else {
                // 未形成封闭区域时沿用普通画笔：只清除红色涂抹处，其余保持不动。
                v = alpha >= 16 ? 255 - alpha : 255;
            }
            out.data[i] = v;
            out.data[i + 1] = v;
            out.data[i + 2] = v;
            out.data[i + 3] = 255;
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").putImageData(out, 0, 0);
        onApply(layer, canvas.toDataURL("image/png"));
    };
    const frameStyle = {
        position: "relative",
        width: "100%",
        borderRadius: 16,
        overflow: "hidden",
        background: "#000",
        border: `1px solid ${theme.node.stroke}`,
    };
    const overlay = {
        position: "absolute",
        left: 0,
        top: 0,
        width: "100%",
        height: "auto",
        opacity: 0.55,
        touchAction: "none",
        cursor: status === "ready" ? "none" : "default",
    };
    const statusText = status === "error" ? error : "正在读取画面…";
    return h("div", { className: "space-y-3" },
        h("div", { style: { fontSize: 12, color: theme.node.text, lineHeight: "20px" } },
            layer === "keep"
                ? "保留区遮罩 keep_mask：涂抹需要强制不透明的区域（如与背景同色而出现破洞的主体部位）。也可以画出封闭轮廓，松开画笔后会立即显示自动填充的内部，点应用时生效。"
                : "清除区 garbage_mask：涂抹要强制透明清除的区域（如背景残留、杂物），其余区域保持不动。也可以画出封闭轮廓，松开画笔后会立即显示自动填充的外部并清除，轮廓内部保留；未闭合时只清除涂抹处。"
        ),
        h("div", { style: frameStyle },
            h("canvas", { ref: baseRef, style: { display: "block", width: "100%", height: "auto" } }),
            h("canvas", {
                ref: paintRef,
                onPointerDown,
                onPointerMove,
                onPointerUp,
                onPointerCancel: onPointerUp,
                onPointerEnter: updateCursor,
                onPointerLeave: (e) => { if (!drawingRef.current) hideCursor(); },
                style: overlay,
            }),
            status === "ready" && cursor.visible
                ? h("div", {
                    style: {
                        position: "absolute",
                        left: cursor.left,
                        top: cursor.top,
                        width: Math.max(4, brush * cursor.scale),
                        height: Math.max(4, brush * cursor.scale),
                        borderRadius: "50%",
                        border: `1px ${erase ? "dashed" : "solid"} ${color}`,
                        background: `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${erase ? 0.08 : 0.25})`,
                        boxShadow: "0 0 0 1px rgba(0,0,0,0.55)",
                        transform: "translate(-50%, -50%)",
                        pointerEvents: "none",
                        zIndex: 2,
                    },
                })
                : null,
            status !== "ready"
                ? h("div", { style: { position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, textAlign: "center", color: status === "error" ? "#fca5a5" : "#e5e7eb", fontSize: 12, background: "rgba(0,0,0,0.6)" } }, statusText)
                : null
        ),
        h("div", { className: "flex flex-wrap items-center gap-2" },
            h(Button, { size: "small", type: erase ? "primary" : "default", onClick: () => setErase((v) => !v) }, erase ? "橡皮擦（开）" : "橡皮擦"),
            h(Button, { size: "small", onClick: clearAll }, "清空"),
            h("span", { style: { fontSize: 12, color: theme.node.muted, marginLeft: 6 } }, "笔刷大小"),
            h("div", { style: { width: 180 } }, h(Slider, { min: 4, max: 200, step: 1, value: brush, onChange: (v) => setBrush(v) })),
            h("span", { style: { fontSize: 12, color: theme.node.text, width: 44 } }, `${brush}px`)
        ),
        h("div", { style: { fontSize: 11, color: theme.node.muted, lineHeight: "18px" } },
            "遮罩整段视频共用（静态）。可先在参数窗口把预览视频停到合适画面再点「绘制」。绿色画笔=强制保留不透明，红色画笔=强制透明清除。封闭轮廓在松开画笔后立即预览填充：保留区补满内部，清除区填满外部并清除，应用遮罩时生效。"
        ),
        h("div", { className: "flex justify-end gap-2" },
            h(Button, { onClick: onCancel }, "返回"),
            h(Button, { type: "primary", disabled: status !== "ready", onClick: apply }, "应用遮罩")
        )
    );
}

function AutoKeyDialog({ host, payload, open, close }) {
    const { Button, Modal, Select, Slider, Input, Switch } = getAntd();
    const Scissors = runtime()?.lucide?.Scissors;
    const nodeId = payload?.nodeId || "";
    const node = host.getNode(nodeId);
    const theme = host.theme;
    const [params, setParams] = useState(() => ({ ...lastParams }));
    const [advanced, setAdvanced] = useState(false);
    const [keepMask, setKeepMask] = useState(null);
    const [garbageMask, setGarbageMask] = useState(null);
    const [editLayer, setEditLayer] = useState(null);
    const [editTime, setEditTime] = useState(0);
    const previewRef = useRef(null);
    useEffect(() => {
        if (open) {
            setParams({ ...lastParams });
            setKeepMask(null);
            setGarbageMask(null);
            setEditLayer(null);
            setEditTime(0);
        }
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

    const startMaskEdit = (layer) => {
        if (!node?.metadata?.content) return;
        const video = previewRef.current;
        setEditTime(video && Number.isFinite(video.currentTime) ? video.currentTime : 0);
        setEditLayer(layer);
    };
    const maskRow = (layer, title, desc, value) => h("div", { key: layer, className: "flex items-center justify-between gap-2", style: { padding: "6px 0", borderTop: `1px solid ${theme.node.stroke}` } },
        h("div", { style: { minWidth: 0 } },
            h("div", { style: { fontSize: 12, color: theme.node.text } },
                title,
                h("span", { style: { fontSize: 11, marginLeft: 6, color: value ? "#22c55e" : theme.node.muted } }, value ? "已绘制" : "未设置")
            ),
            h("div", { style: { fontSize: 11, color: theme.node.muted } }, desc)
        ),
        h("div", { className: "flex shrink-0 items-center gap-1" },
            h(Button, { size: "small", onClick: () => startMaskEdit(layer) }, value ? "编辑" : "绘制"),
            value
                ? h(Button, { size: "small", type: "link", danger: true, onClick: () => (layer === "keep" ? setKeepMask(null) : setGarbageMask(null)) }, "清除")
                : null
        )
    );
    const run = () => {
        lastParams = { ...params };
        close();
        void runAutoKey(node, host, params, { keep: keepMask, garbage: garbageMask });
    };

    const children = [
        h("div", { className: "overflow-hidden rounded-2xl border bg-black", style: { borderColor: theme.node.stroke }, key: "preview" },
            hasVideo
                ? h("video", { ref: previewRef, src: node.metadata.content, controls: true, playsInline: true, className: "max-h-[220px] w-full bg-black object-contain" })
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
        h("div", { key: "masks", className: "rounded-xl border p-3", style: { borderColor: theme.node.stroke } },
            h("div", { style: { fontSize: 12, color: theme.node.muted, marginBottom: 2 } }, "遮罩（可选 · 静态）"),
            h("div", { style: { fontSize: 11, color: theme.node.muted, lineHeight: "18px", marginBottom: 6 } },
                "整段视频共用一张遮罩；在某个画面时刻涂抹后，所有帧都按同一区域生效。"
            ),
        maskRow("keep", "保留区 keep_mask", "强制不透明 · 自动填充内部：画出封闭轮廓，松开画笔立即预览圈内补满，应用时生效", keepMask),
        maskRow("garbage", "清除区 garbage_mask", "强制透明 · 自动填充外部：画出封闭轮廓，松开画笔立即预览清掉圈外、圈内保留，应用时生效（未闭合时只清除涂抹处）", garbageMask)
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

    const editor = editLayer
        ? h(MaskPainter, {
            key: `mask-${editLayer}`,
            layer: editLayer,
            theme,
            src: node.metadata.content,
            frameTime: editTime,
            initialMask: editLayer === "keep" ? keepMask : garbageMask,
            onApply: (layer, dataUrl) => {
                if (layer === "keep") setKeepMask(dataUrl);
                else setGarbageMask(dataUrl);
                setEditLayer(null);
            },
            onCancel: () => setEditLayer(null),
        })
        : null;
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
    }, editor || h("div", { className: "space-y-3", style: { color: theme.node.text } }, ...children));
}

async function createTask(host, source, params, masks, signal) {
    const response = await fetch(source, { signal });
    if (!response.ok) throw new Error(`读取源视频失败：HTTP ${response.status}`);
    const blob = await response.blob();
    const form = new FormData();
    form.append("video", blob, "source.mp4");
    for (const [key, value] of Object.entries(params)) {
        form.append(key, String(value));
    }
    for (const field of ["keep_mask", "garbage_mask"]) {
        const dataUrl = masks && (field === "keep_mask" ? masks.keep : masks.garbage);
        if (!dataUrl) continue;
        const maskResponse = await fetch(dataUrl, { signal });
        form.append(field, await maskResponse.blob(), `${field}.png`);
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

async function runAutoKey(node, host, params, masks) {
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
        const taskId = await createTask(host, node.metadata.content, params, masks, job.signal);
        host.updateMetadata(childId, {
            videoTaskId: taskId,
            videoTaskProvider: "openai",
            model: "h3-transparent-video",
            params: {
                backdrop: params.backdrop,
                output_format: params.output_format,
                keep_mask: Boolean(masks?.keep),
                garbage_mask: Boolean(masks?.garbage),
            },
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
export const version = "1.0.7";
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
