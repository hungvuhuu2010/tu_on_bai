/*
 * on-bai.js
 * Module hiển thị phần ÔN BÀI.
 * Nhận dữ liệu JSON đã được drive-api.js tải từ Google Drive.
 */

const controllers = new WeakMap();

export function normalizeActive(value) {
    const text = String(value ?? "").trim().toLowerCase();
    return !["false", "0", "no", "inactive", "off"].includes(text);
}

export function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
}

export function getStudyConfig(rowsOrObject = []) {
    if (!Array.isArray(rowsOrObject)) return { ...rowsOrObject };
    return rowsOrObject.reduce((result, row) => {
        const key = String(row.config_key ?? "").trim();
        if (key) result[key] = row.value;
        return result;
    }, {});
}

export function getStudyTopicList(data) {
    return buildStudySections(data);
}

export function buildStudySections(data) {
    const knowledge = (data?.knowledge || [])
        .filter(row => row.knowledge_id && normalizeActive(row.active))
        .slice()
        .sort((a, b) => Number(a.order_no || 0) - Number(b.order_no || 0));

    const infoRows = (data?.topicInfo || [])
        .filter(row => row.topic_id && normalizeActive(row.active))
        .slice()
        .sort((a, b) => Number(a.order_no || 0) - Number(b.order_no || 0));

    // Gom kiến thức theo topic_id (mã nhóm), không dùng lesson_id.
    const grouped = new Map();
    knowledge.forEach(row => {
        const id = String(row.topic_id || "other").trim();
        if (!grouped.has(id)) grouped.set(id, []);
        grouped.get(id).push(row);
    });

    // TOPIC_INFO cũng được đối chiếu theo topic_id.
    const infoMap = new Map(infoRows.map(row => [String(row.topic_id).trim(), row]));
    const sections = [];

    // Tạo section từ các topic_id có knowledge; vẫn hoạt động khi TOPIC_INFO rỗng.
    for (const [id, items] of grouped.entries()) {
        const info = infoMap.get(id);
        sections.push({
            id,
            title: info?.topic_name || items[0]?.title || id,
            description: info?.description || items[0]?.summary || "",
            order_no: Number(info?.order_no ?? items[0]?.order_no ?? 9999),
            knowledge: items
        });
    }

    return sections.sort((a, b) => a.order_no - b.order_no);
}


export function getStudySectionById(data, sectionId) {
    return buildStudySections(data).find(section => section.id === sectionId) || null;
}

export function getStudyKnowledgeById(data, knowledgeId) {
    return (data?.knowledge || []).find(row =>
        String(row.knowledge_id) === String(knowledgeId)
    ) || null;
}

export function searchStudyKnowledge(data, keyword) {
    const query = String(keyword || "").trim().toLocaleLowerCase("vi");
    if (!query) return data?.knowledge || [];
    return (data?.knowledge || []).filter(row => {
        const haystack = [
            row.title, row.summary, row.content, row.keywords
        ].join(" ").toLocaleLowerCase("vi");
        return haystack.includes(query);
    });
}

function renderImage(row) {
    const url = row.image_url || "";
    if (!url) return "";

    return `
        <figure class="study-figure study-image-loading">
            <div class="study-image-placeholder" role="status" aria-live="polite">
                <span class="study-image-spinner" aria-hidden="true"></span>
                <span>Đang tải hình ảnh...</span>
            </div>
            <img src="${escapeHTML(url)}"
                 alt="${escapeHTML(row.image_alt || row.title || "Hình minh họa")}"
                 loading="lazy"
                 onload="this.parentElement.classList.remove('study-image-loading'); this.previousElementSibling.remove();"
                 onerror="this.parentElement.classList.remove('study-image-loading'); this.style.display='none'; this.previousElementSibling.innerHTML='<span class=&quot;study-image-error&quot;>Không tải được hình ảnh</span>';">
            ${row.image_alt ? `<figcaption>${escapeHTML(row.image_alt)}</figcaption>` : ""}
        </figure>`;
}


// Chỉ hỗ trợ một số định dạng an toàn cho hệ thống kiến thức.
function renderKnowledgeText(value) {
    const tokens = [];

    const token = html => {
        const key = `__KN_FORMAT_${tokens.length}__`;
        tokens.push(html);
        return key;
    };

    let text = String(value ?? "")
        // Xuống dòng HTML
        .replace(/<\s*br\s*\/?\s*>/gi, () => token("<br>"))

        // Chữ đậm
        .replace(/<\s*(b|strong)\s*>/gi, () => token("<strong>"))
        .replace(/<\s*\/\s*(b|strong)\s*>/gi, () => token("</strong>"))

        // Chữ nghiêng
        .replace(/<\s*(i|em)\s*>/gi, () => token("<em>"))
        .replace(/<\s*\/\s*(i|em)\s*>/gi, () => token("</em>"));

    // Escape nội dung trước khi cho phép định dạng
    text = escapeHTML(text)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/__(.+?)__/g, "<strong>$1</strong>")
        .replace(/\*(.+?)\*/g, "<em>$1</em>")
        .replace(/_(.+?)_/g, "<em>$1</em>");

    // Khôi phục các thẻ định dạng được cho phép
    tokens.forEach((html, index) => {
    text = text.replaceAll(`__KN_FORMAT_${index}__`, html);
    });

    return text;
}

function getKnowledgeImages(row) {
    const source = row?.image_urls ?? row?.images ?? row?.image_url ?? row?.image ?? "";
    let list = [];
    if (Array.isArray(source)) {
        list = source;
    } else {
        const raw = String(source ?? "").trim();
        if (!raw) return [];
        if (raw.startsWith("[") || raw.startsWith("{")) {
            try {
                const parsed = JSON.parse(raw);
                list = Array.isArray(parsed) ? parsed : [parsed];
            } catch (_) {
                list = [];
            }
        } else {
            list = raw.split(/\r\n|\r|\n/).map(path => path.trim()).filter(Boolean);
        }
    }
    return list.map(item => {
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
}




function renderKnowledgeImage(image, index) {
    return `
        <figure class="study-figure study-image-loading">
            <div class="study-image-placeholder" role="status" aria-live="polite">
                <span class="study-image-spinner" aria-hidden="true"></span>
                <span>Đang tải hình ảnh...</span>
            </div>
            <img src="${escapeHTML(image.url)}"
                 alt="${escapeHTML(image.alt || `Hình minh họa ${index + 1}`)}"
                 loading="lazy"
                 onload="this.parentElement.classList.remove('study-image-loading'); this.previousElementSibling.remove();"
                 onerror="this.parentElement.classList.remove('study-image-loading'); this.style.display='none'; this.previousElementSibling.innerHTML='<span class=&quot;study-image-error&quot;>Không tải được hình ảnh</span>';">
            ${image.alt ? `<figcaption>${escapeHTML(image.alt)}</figcaption>` : ""}
        </figure>`;
}




function replaceImageMarkers(text, images) {
    // [IMG1] ứng với ảnh đầu tiên, [IMG2] ảnh thứ hai...; có thể gọi lại marker.
    return String(text).replace(/\[IMG(\d+)\]/gi, (marker, number) => {
        const index = Number(number) - 1;
        if (!Number.isInteger(index) || index < 0 || !images[index]) return marker;
        return renderKnowledgeImage(images[index], index);
    });
}


function renderKnowledgeCard(row) {
    const images = getKnowledgeImages(row);

    const paragraphs = String(row.content || "")
        .split(/\r\n|\r|\n/)
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => {
            let text = String(line);

            // Bảo vệ công thức LaTeX trước khi mã hóa HTML và xử lý Markdown.
            // Token không chứa dấu "_" hoặc "*" để không bị regex Markdown tác động.
            const mathTokens = [];

            text = text.replace(
                /\$\$[\s\S]+?\$\$|\$(?!\$)(?:\\.|[^$\\])*?\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/g,
                formula => {
                    const token = `KNMATHPLACEHOLDER${mathTokens.length}END`;
                    mathTokens.push(formula);
                    return token;
                }
            );

            // Mã hóa HTML sau khi đã tách công thức khỏi văn bản.
            text = escapeHTML(text);

            text = text.replace(/&lt;br\s*\/?&gt;/gi, "<br>");
            text = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
            text = text.replace(/__(.+?)__/g, "<strong>$1</strong>");
            text = text.replace(/\*(.+?)\*/g, "<em>$1</em>");
            text = text.replace(/_(.+?)_/g, "<em>$1</em>");

            text = replaceImageMarkers(text, images);

            // Khôi phục công thức sau định dạng Markdown.
            // Mã hóa HTML để các ký tự như <, > không trở thành HTML thật.
            mathTokens.forEach((formula, index) => {
                text = text.replaceAll(
                    `KNMATHPLACEHOLDER${index}END`,
                    () => escapeHTML(formula)
                );
            });
            return `<p>${text}</p>`;
        })
        .join("");

    const keywords = Array.isArray(row.keywords)
        ? row.keywords
        : String(row.keywords || "").split(/[;,]/).map(x => x.trim()).filter(Boolean);

    return `
        <section class="knowledge-card" id="knowledge-${escapeHTML(row.knowledge_id)}">
            <div class="knowledge-text">${paragraphs}</div>
            ${keywords.length ? `<div class="knowledge-keywords"></div>` : ""}
        </section>`;
}



export function renderStudySection(data, sectionId, contentElement) {
    const section = getStudySectionById(data, sectionId);
    if (!section || !contentElement) return null;

    const count = section.knowledge.length;
    const description = section.description
        ? `<p class="section-description">` : "";

    const content = count
        ? section.knowledge.map(renderKnowledgeCard).join("")
        : `<div class="empty-state">Đề mục này chưa có nội dung kiến thức được kích hoạt.</div>`;

    contentElement.innerHTML = `
        <header class="study-section-header">
            <h2>${escapeHTML(section.title)}</h2>
            ${description}
        </header>
        ${content}`;
	
	if (window.MathJax?.startup?.promise) {
        window.MathJax.startup.promise
            .then(() => window.MathJax.typesetPromise([contentElement]))
            .catch(error => console.error("MathJax render error:", error));
    }

    return section;
}

export function renderStudyLesson({
    data,
    navElement,
    contentElement,
    questionCountElement = null
}) {
    if (!data) throw new Error("Thiếu dữ liệu bài học.");
    if (!navElement || !contentElement) {
        throw new Error("Không tìm thấy vùng mục lục hoặc vùng nội dung bài học.");
    }

    const sections = buildStudySections(data);
    let currentSectionId = sections[0]?.id || null;

    function renderNavigation() {
        navElement.innerHTML = sections.map((section, index) => {
            const count = section.knowledge.length;
            const questions = Number(data.questionCounts?.[section.id] || 0);
            return `
                <button type="button"
                        class="${section.id === currentSectionId ? "active" : ""}"
                        data-study-section="${escapeHTML(section.id)}">
                    <span>${index + 1}. ${escapeHTML(section.title)}</span>
                    <small>${count} mục${questions ? ` · ${questions} câu` : ""}</small>
                </button>`;
        }).join("") || `<div class="empty-state">Chưa có đề mục kiến thức.</div>`;
    }

    function selectSection(sectionId) {
        currentSectionId = sectionId;
        renderNavigation();
        return renderStudySection(data, sectionId, contentElement);
    }

    navElement.addEventListener("click", event => {
        const button = event.target.closest("[data-study-section]");
        if (!button) return;
        selectSection(button.dataset.studySection);
    });

    renderNavigation();
    if (currentSectionId) selectSection(currentSectionId);
    else contentElement.innerHTML = `<div class="empty-state">Chủ đề chưa có nội dung ôn bài.</div>`;

    const controller = {
        selectSection,
        getSections: () => sections,
        getCurrentSectionId: () => currentSectionId,
        search: keyword => searchStudyKnowledge(data, keyword),
        getData: () => data,
        updateQuestionData: questionData => {
            Object.assign(data, questionData || {});
            renderNavigation();
            if (questionCountElement) {
                const availableCount = Number.isFinite(Number(data.questionAvailable))
                    ? Number(data.questionAvailable)
                    : (data.questions || []).filter(row => normalizeActive(row.active)).length;
                questionCountElement.textContent =
                    `${availableCount} câu hỏi khả dụng trong ngân hàng`;
            }
        }
    };



    controllers.set(navElement, controller);
    if (questionCountElement) {
        const availableCount = Number.isFinite(Number(data.questionAvailable))
            ? Number(data.questionAvailable)
            : (data.questions || []).filter(row => normalizeActive(row.active)).length;
        questionCountElement.textContent =
            `${availableCount} câu hỏi khả dụng trong ngân hàng`;
    }
    return controller;
}

export function getStudyController(navElement) {
    return controllers.get(navElement) || null;
}
