import path from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const inject = ["gateway"];

const BACKDROPS = [
    "Auto",
    "Green screen",
    "Blue screen",
    "Black (fire / glow / sparks)",
    "White (smoke / ink / dust)",
    "Custom colour",
];

const FORMATS = [
    "WebM VP9 alpha (web)",
    "ProRes 4444 (.mov) - Premiere/AE/Resolve",
    "ProRes 4444 + PNG sequence",
    "PNG sequence (RGBA)",
    "QuickTime Animation (.mov, lossless)",
    "Don't save (preview only)",
];

function num(value, fallback, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function collectH3tv(item) {
    for (const output of Object.values(item?.outputs || {})) {
        const payload = output?.h3tv;
        if (!payload) continue;
        const entry = Array.isArray(payload) ? payload[0] : payload;
        if (entry && typeof entry === "object") return entry;
    }
    return null;
}

const MASK_FIELDS = ["keep_mask", "garbage_mask"];

function isPngBuffer(buffer) {
    return Buffer.isBuffer(buffer) && buffer.length > 8
        && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
}

export function apply(ctx) {
    const runtime = ctx.gateway.videos.getRuntime();
    const router = ctx.gateway.createRouter();

    router.get("/v1/videos/auto-key/ready", async (_req, res) => {
        try {
            const info = await runtime.comfy.objectInfo();
            const missing = ["H3TransparentVideo_SatoDive", "LoadVideo"].filter((name) => !info?.[name]);
            res.json({ ok: missing.length === 0, missing });
        } catch (error) {
            res.json({ ok: false, missing: ["H3TransparentVideo_SatoDive", "LoadVideo"], error: error?.message || String(error) });
        }
    });

    router.post("/v1/videos/auto-key", runtime.upload.any(), async (req, res) => {
        const body = req.body || {};
        const files = Array.isArray(req.files) ? req.files : [];
        const mediaFiles = files.filter((f) => f?.buffer && !MASK_FIELDS.includes(f.fieldname));
        const masks = {};
        for (const field of MASK_FIELDS) {
            const file = files.find((f) => f?.fieldname === field && f.buffer && f.buffer.length > 0);
            if (!file) continue;
            if (!isPngBuffer(file.buffer)) {
                throw new runtime.HttpError(`遮罩 ${field} 必须是 PNG 图片（白=生效区域，黑=不生效）`, {
                    status: 400,
                    code: "invalid_mask",
                });
            }
            masks[field] = file;
        }
        const source = mediaFiles.find((f) => (
            /^videos?(\[\])?$/i.test(f.fieldname || "") || String(f.mimetype || "").startsWith("video/")
        )) || mediaFiles[0];
        if (!source) {
            throw new runtime.HttpError("自动抠图缺少输入视频", { status: 400, code: "missing_input_video" });
        }

        const backdrop = BACKDROPS.includes(body.backdrop) ? body.backdrop : "Auto";
        const outputFormat = FORMATS.includes(body.output_format) ? body.output_format : "WebM VP9 alpha (web)";
        const params = {
            backdrop,
            custom_color: typeof body.custom_color === "string" && /^#[0-9a-fA-F]{6}$/.test(body.custom_color)
                ? body.custom_color : "#00B140",
            screen_gain: num(body.screen_gain, 1.0, 0.5, 2.0),
            screen_balance: num(body.screen_balance, 0.0, 0.0, 1.0),
            shadows: body.shadows === "Remove" ? "Remove" : "Keep",
            plate_fix: num(body.plate_fix, 1.0, 0.0, 1.0),
            clip_black: num(body.clip_black, 0.03, 0.0, 0.5),
            clip_white: num(body.clip_white, 0.95, 0.5, 1.0),
            edge_solve: body.edge_solve === undefined ? true : String(body.edge_solve) !== "false",
            edge_detail: Math.round(num(body.edge_detail, 2, 0, 8)),
            choke: num(body.choke, 0.0, -4.0, 4.0),
            softness: num(body.softness, 0.0, 0.0, 4.0),
            despill: num(body.despill, 1.0, 0.0, 1.0),
            edge_extend: body.edge_extend === undefined ? true : String(body.edge_extend) !== "false",
            despeckle: Math.round(num(body.despeckle, 8, 0, 200)),
            temporal: num(body.temporal, 0.5, 0.0, 1.0),
            output_format: outputFormat,
            filename: "auto_key",
            fps: num(body.fps, 0.0, 0.0, 120.0),
            alpha_type: body.alpha_type === "Premultiplied" ? "Premultiplied" : "Straight (recommended)",
            preview_on: "Checkerboard",
            preview_video: false,
            fill_holes: Math.round(num(body.fill_holes, 0, 0, 16)),
        };

        const task = runtime.tasks.create({
            model: "h3-transparent-video",
            request: {
                mode: "auto-key",
                video: source.originalname || "input.mp4",
                backdrop: params.backdrop,
                output_format: params.output_format,
                keep_mask: Boolean(masks.keep_mask),
                garbage_mask: Boolean(masks.garbage_mask),
            },
        });

        runtime.tasks.enqueue(task, async (_task, progress, signal) => {
            const comfy = runtime.comfy;
            progress?.({ phase: "uploading", progress: 0.05 });
            const uploaded = await comfy.uploadImage(
                source.buffer,
                `autokey-${task.id}.mp4`,
                source.mimetype || "video/mp4"
            );
            const loaded = uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : uploaded.name;
            const workflow = {
                "1": { class_type: "LoadVideo", inputs: { file: loaded } },
                "2": {
                    class_type: "H3TransparentVideo_SatoDive",
                    inputs: { ...params, filename: `autokey_${task.id.replace(/[^a-zA-Z0-9_]/g, "_")}`, video: ["1", 0] },
                },
            };
            let nextId = 3;
            for (const field of MASK_FIELDS) {
                const maskFile = masks[field];
                if (!maskFile) continue;
                progress?.({ phase: "uploading", progress: 0.06 });
                const uploadedMask = await comfy.uploadImage(
                    maskFile.buffer,
                    `autokey-${task.id}-${field}.png`,
                    maskFile.mimetype || "image/png"
                );
                const maskPath = uploadedMask.subfolder ? `${uploadedMask.subfolder}/${uploadedMask.name}` : uploadedMask.name;
                const loadId = String(nextId++);
                const maskId = String(nextId++);
                workflow[loadId] = { class_type: "LoadImage", inputs: { image: maskPath } };
                workflow[maskId] = { class_type: "ImageToMask", inputs: { image: [loadId, 0], channel: "red" } };
                workflow["2"].inputs[field] = [maskId, 0];
            }
            const submitted = await comfy.submit(workflow, { signal, requestId: req.id, clientId: `autokey-${task.id}` });
            const promptId = submitted.promptId;
            progress?.({ promptId, phase: "keying", progress: 0.1 });

            const started = Date.now();
            const deadline = started + 30 * 60 * 1000;
            let lastStatus = null;
            while (Date.now() < deadline) {
                if (signal?.aborted) {
                    await comfy.cancel?.(promptId).catch(() => undefined);
                    throw new Error("自动抠图已取消");
                }
                const history = await comfy.history(promptId);
                const item = history?.[promptId] || history;
                if (item) {
                    const status = item.status || {};
                    lastStatus = status.status_str || lastStatus;
                    if (status.status_str === "error") {
                        const detail = (Array.isArray(status.messages) ? status.messages.flat() : [])
                            .map((entry) => (typeof entry === "string" ? entry : entry?.message || ""))
                            .filter(Boolean)
                            .join("；");
                        throw new Error(`自动抠图失败：${detail || "ComfyUI 执行错误"}`);
                    }
                    const h3tv = collectH3tv(item);
                    if (h3tv) {
                        const candidates = Array.isArray(h3tv.files) ? h3tv.files : [];
                        const picked = candidates.find((f) => /\.webm$/i.test(f.filename || ""))
                            || candidates.find((f) => /\.(mov|png)$/i.test(f.filename || ""))
                            || candidates[0];
                        if (picked) {
                            const viewed = await comfy.view({
                                filename: picked.filename,
                                subfolder: picked.subfolder || "",
                                type: picked.type || "output",
                            });
                            const ext = path.extname(picked.filename || "").replace(/^\./, "") || "webm";
                            const mimeType = viewed.contentType
                                || (ext === "webm" ? "video/webm" : ext === "mov" ? "video/quicktime" : "image/png");
                            progress?.({ promptId, phase: "completed", progress: 0.99 });
                            runtime.logger?.info?.(`video auto-key ${promptId} ${task.id}`);
                            return { buffer: viewed.buffer, ext, mimeType, promptId };
                        }
                        throw new Error(`自动抠图节点未产出文件：${h3tv.report || "无输出"}`);
                    }
                    if (status.completed) throw new Error("自动抠图工作流没有返回 H3 Transparent Video 结果");
                }
                const elapsed = Date.now() - started;
                progress?.({ promptId, phase: "keying", progress: Math.min(0.95, 0.1 + elapsed / 600000) });
                await sleep(1500);
            }
            await comfy.cancel?.(promptId).catch(() => undefined);
            throw new Error("自动抠图超时，已取消 ComfyUI 中的任务");
        });

        res.json({ id: task.id, object: "video", status: "queued", progress: 0, created_at: Math.floor(Date.now() / 1000) });
    });

    ctx.effect(() => ctx.gateway.routes.mount("video-auto-key", router));
}
