/*
 * drive-api.js
 * Adapter cho API Code.gs hiện có.
 * Endpoint đã triển khai của người dùng được cấu hình sẵn bên dưới.
 */

const API_URL = "https://script.google.com/macros/s/AKfycbz-jECzL6SgAHgAszxhiTrtbWKFT2vcXDD_kO9VosokC9G_AO_e25bLCIHZFHibtVYW/exec";

function jsonpRequest(params, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        const callbackName = "__tuOnBai_" +
            Date.now() + "_" + Math.random().toString(36).slice(2);
        const script = document.createElement("script");
        let timeoutId;
        let settled = false;

        const cleanup = () => {
            if (timeoutId) window.clearTimeout(timeoutId);
            delete window[callbackName];
            script.remove();
        };

        const fail = error => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(error);
        };

        window[callbackName] = payload => {
            if (settled) return;
            settled = true;
            cleanup();
            if (!payload || payload.ok !== true) {
                reject(new Error(payload?.error || "API trả về dữ liệu không hợp lệ."));
                return;
            }
            resolve(payload.data);
        };

        timeoutId = window.setTimeout(() => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timeoutId);
            script.remove();

            // Giữ callback dạng no-op trong thời gian ngắn để phản hồi JSONP
            // đến muộn sau timeout không gây ReferenceError.
            window[callbackName] = () => {
                window.clearTimeout(lateCleanupId);
                delete window[callbackName];
            };
            const lateCleanupId = window.setTimeout(() => {
                delete window[callbackName];
            }, 5 * 60 * 1000);

            reject(new Error(
                `API quá thời gian chờ ${Math.round(timeoutMs / 1000)} giây. ` +
                "Request đã bị frontend kết thúc; hãy kiểm tra Apps Script Executions."
            ));
        }, timeoutMs);

        const query = new URLSearchParams({
            ...params,
            callback: callbackName,
            _: String(Date.now())
        });


        script.onerror = () => {
            fail(new Error(
                "Không tải được Apps Script API. Kiểm tra URL /exec và triển khai JSONP trong Code.gs."
            ));
        };

        script.src = `${API_URL}?${query.toString()}`;
        document.head.appendChild(script);
    });
}



export async function fetchSubjects() {
    const rows = await jsonpRequest({ action: "getSubjects" });
    return (Array.isArray(rows) ? rows : []).map(row => ({
        ...row,
        subject_id: String(row.id ?? row.subject_id ?? "").trim(),
        subject_name: String(row.name ?? row.subject_name ?? "").trim()
    })).filter(row => row.subject_id && row.subject_name);
}

export async function fetchTopics(subjectId) {
    const rows = await jsonpRequest({
        action: "getTopics",
        subject_id: subjectId
    });

    return (Array.isArray(rows) ? rows : []).map(row => {
        const lessonId = String(row.lesson_id ?? row.id ?? "").trim();
        return {
            ...row,
            lesson_id: lessonId,
            // Alias tạm để frontend hiện tại chưa phải đổi ngay.
            topic_id: lessonId,
            subject_id: String(row.subject_id ?? subjectId ?? "").trim(),
            topic_name: String(row.topic_name ?? row.name ?? "").trim(),
            parent_topic_id: String(
                row.parent_topic_id ??
                row.parent_id ??
                row.topic_parent_id ??
                row.parentTopicId ??
                ""
            ).trim(),
            folder_name: String(row.folder_name ?? "").trim(),
            chapter: String(row.chapter ?? "").trim(),
            keywords: String(row.keywords ?? "").trim(),
            order_no: Number(row.order_no ?? 0),
            active: row.active ?? true
        };
    }).filter(row => row.lesson_id && row.topic_name);
}


// Hàm tương thích: các nơi khác đang dùng fetchTopicData vẫn hoạt động.
export async function fetchTopicKnowledge(topicId) {
    const knowledgePromise = jsonpRequest({
        action: "getKnowledgeAll",
        lesson_id: topicId
    });
    const topicInfoPromise = jsonpRequest({
        action: "getTopicInfo",
        lesson_id: topicId
    });

    const [knowledgeResult, topicInfoResult] = await Promise.allSettled([
        knowledgePromise,
        topicInfoPromise
    ]);

    if (knowledgeResult.status !== "fulfilled") {
        throw knowledgeResult.reason;
    }

    const knowledgeRows = Array.isArray(knowledgeResult.value)
        ? knowledgeResult.value : [];
    const topicInfo = topicInfoResult.status === "fulfilled"
        ? topicInfoResult.value : [];

    // Hỗ trợ ảnh cũ (1 URL), danh sách URL/path nhiều dòng, hoặc array JSON.
    // Chuẩn hóa JSON ảnh [{path/url, alt}], đồng thời hỗ trợ dữ liệu ảnh cũ.
    const parseImageList = value => {
        if (Array.isArray(value)) return value;
        const raw = String(value ?? "").trim();
        if (!raw) return [];
        if (raw.startsWith("[") || raw.startsWith("{")) {
            try {
                const parsed = JSON.parse(raw);
                return Array.isArray(parsed) ? parsed : [parsed];
            } catch (_) {
                return [];
            }
        }
        return raw.split(/\r\n|\r|\n/).map(path => path.trim()).filter(Boolean);
    };

    const knowledge = knowledgeRows.map(row => {
        const rawImages = row.image_urls ?? row.images ?? row.image ?? row.image_url ?? "";
        const images = parseImageList(rawImages).map(item => {
            if (item && typeof item === "object") {
                return {
                    url: String(item.url ?? item.image_url ?? item.src ?? item.path ?? item.file ?? "").trim(),
                    alt: String(item.alt ?? row.image_alt ?? row.title ?? "Hình minh họa").trim()
                };
            }
            return {
                url: String(item ?? "").trim(),
                alt: String(row.image_alt ?? row.title ?? "Hình minh họa").trim()
            };
        }).filter(image => image.url);
        return {
			...row,
			knowledge_id: String(row.id ?? row.knowledge_id ?? "").trim(),
			topic_id: String(row.topic_id ?? "").trim(),
			image_urls: images,
			image_url: images[0]?.url || "",
			image_alt: images[0]?.alt || row.image_alt || row.title || "Hình minh họa",
			active: true
		};
    }).filter(row => row.knowledge_id);



    return {
        knowledge,
        topicInfo: Array.isArray(topicInfo) ? topicInfo : []
    };
}

export async function fetchTopicQuestions(topicId) {
    const questionPromise = jsonpRequest({
        action: "getQuestionPool",
        lesson_id: topicId,
        limit: "30"
    });
    const countsPromise = jsonpRequest({
        action: "getQuestionCounts",
        lesson_id: topicId
    });

    const [questionResult, countsResult] = await Promise.allSettled([
        questionPromise,
        countsPromise
    ]);

    const pool = questionResult.status === "fulfilled"
        ? questionResult.value : { questions: [], available: 0 };
    const counts = countsResult.status === "fulfilled"
        ? countsResult.value : {};
    const questions = Array.isArray(pool?.questions) ? pool.questions : [];

    return {
        questions,
        questionCounts: counts || {},
        questionAvailable: Number(pool?.available || questions.length),
        questionLoadError: questionResult.status === "rejected"
            ? questionResult.reason?.message || "Không tải được ngân hàng câu hỏi."
            : ""
    };
}

/*
export async function generateAIPracticeQuestions(topicId, sectionIds, count = 10, options = {}) {
    return jsonpRequest({
        action: "generatePracticeQuestions",
        topic_id: topicId,
        section_ids: JSON.stringify(sectionIds || []),
        count: String(count),
        topic_name: String(options.topicName || ""),
        keyword: String(options.keyword || "")
    }, 180000);
}
*/
export async function generateAIPracticeQuestions(topicId, sectionIds, count = 10, options = {}) {
    const params = {
        action: "generatePracticeQuestions",
        topic_id: topicId,
        section_ids: JSON.stringify(sectionIds || []),
        count: String(count),
        topic_name: String(options.topicName || ""),
        keyword: String(options.keyword || ""),
		allow_external_knowledge: options.allowExternalKnowledge === true ? "true" : "false"
    };

    console.groupCollapsed("[DRIVE API] generatePracticeQuestions - Dữ liệu gửi lên");
    console.log("Tham số request:", params);
    console.log("section_ids sau khi parse:", sectionIds || []);
    console.log("options:", options);
    console.groupEnd();

    return jsonpRequest(params, 180000);
}





