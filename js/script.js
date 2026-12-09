/*
 * script.js
 * Điều phối giao diện; dữ liệu được lấy từ Code.gs đang triển khai.
 */

import {
    fetchSubjects,
    fetchTopics,
    fetchTopicKnowledge,
    fetchTopicQuestions,
	generateAIPracticeQuestions
} from "./drive-api.js";


import { CacheManager } from "./cache-manager.js";
import { renderStudyLesson } from "./on-bai.js";
import { StatsManager } from "./stats-manager.js";


const state = {
    subjects: [],
    topicsBySubject: {},
    currentSubject: null,
    currentTopic: null,
	topicPath: [],

    currentTopicData: null,
    studyController: null,
	multiReviewSelected: new Set(),
	practiceMode: "practice",
	practiceQuestionCount: 10,

    practiceQuestionIndex: 0,
    practiceAnswers: {},
	practiceReviewMode: false,
	practiceGrading: null,
	practiceQuestions: [],
    practiceSelectedTopicIds: [],
    practicePendingMode: null,
	
	practiceDisplayOrders: {},
	practiceSessionId: null,
    practiceSnapshotUpdatedAt: 0,


	historyReturnPage: "subjects",


};

const pages = {
    subjects: document.getElementById("page-subjects"),
    topics: document.getElementById("page-topics"),
    lesson: document.getElementById("page-lesson"),
	multiReview: document.getElementById("page-multi-review"),
	descriptionExam: document.getElementById("page-description-exam"),
    practice: document.getElementById("page-practice"),
	questionRender: document.getElementById("page-question-render"),
	history: document.getElementById("page-history")

};

function navigate(pageName) {
    if (!pages[pageName]) return;

    if (pageName === "history") {
        const activePage = Object.keys(pages).find(name => pages[name]?.classList.contains("active"));
        if (activePage && activePage !== "history") state.historyReturnPage = activePage;
    }

    Object.entries(pages).forEach(([name, element]) => {
        element.classList.toggle("active", name === pageName);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
}


const PRACTICE_SESSION_CACHE_KEY = "practice:active-session";
const PRACTICE_SYNC_CHANNEL_NAME = "TU_ON_BAI_PRACTICE_SYNC";
let practiceSnapshotSaveQueue = Promise.resolve();
const practiceSyncChannel = typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel(PRACTICE_SYNC_CHANNEL_NAME)
    : null;

function buildPracticeSnapshot() {
    if (!state.practiceQuestions?.length || !state.practiceSessionId) return null;

    const now = Date.now();
    return {
        schemaVersion: 1,
        sessionId: state.practiceSessionId,
        status: "in_progress",
        revision: now,
        updatedAt: now,
        startedAt: state.practiceStartedAt || now,

        subject: state.currentSubject ? { ...state.currentSubject } : null,
        topic: state.currentTopic ? { ...state.currentTopic } : null,
        mode: state.practiceMode || "practice",
        questionCount: state.practiceQuestionCount || state.practiceQuestions.length,

        questions: state.practiceQuestions,
        questionIndex: Number(state.practiceQuestionIndex) || 0,
        answers: state.practiceAnswers || {},
        displayOrders: state.practiceDisplayOrders || {},
        selectedTopicIds: state.practiceSelectedTopicIds || [],

        reviewMode: state.practiceReviewMode === true,
        grading: state.practiceGrading || null,

        title: document.getElementById("question-render-title")?.textContent || "",
        subtitle: document.getElementById("question-render-subtitle")?.textContent || ""
    };
}

async function persistPracticeSnapshot({ broadcast = true } = {}) {
    const snapshot = buildPracticeSnapshot();
    if (!snapshot) return false;

    state.practiceSnapshotUpdatedAt = snapshot.updatedAt;

    practiceSnapshotSaveQueue = practiceSnapshotSaveQueue
        .catch(() => {})
        .then(() => CacheManager.set(PRACTICE_SESSION_CACHE_KEY, snapshot, 0));

    try {
        await practiceSnapshotSaveQueue;

        if (broadcast && practiceSyncChannel) {
            practiceSyncChannel.postMessage({
                type: "practice-snapshot-updated",
                snapshot
            });
        }
        return true;
    } catch (error) {
        console.error("Khong the luu phien luyen tap:", error);
        return false;
    }
}

function applyPracticeSnapshot(snapshot, { broadcast = false } = {}) {
    if (!snapshot || snapshot.schemaVersion !== 1 || snapshot.status !== "in_progress") {
        return false;
    }

    if (!Array.isArray(snapshot.questions) || !snapshot.questions.length) return false;

    state.practiceSessionId = snapshot.sessionId;
    state.practiceSnapshotUpdatedAt = Number(snapshot.updatedAt || snapshot.revision || 0);
    state.practiceStartedAt = Number(snapshot.startedAt || Date.now());

    state.currentSubject = snapshot.subject || null;
    state.currentTopic = snapshot.topic || null;
    state.practiceMode = snapshot.mode || "practice";
    state.practiceQuestionCount = Number(snapshot.questionCount || snapshot.questions.length);
    state.practiceQuestions = snapshot.questions;
    state.practiceQuestionIndex = Math.max(
        0,
        Math.min(Number(snapshot.questionIndex) || 0, snapshot.questions.length - 1)
    );
    state.practiceAnswers = snapshot.answers || {};
    state.practiceDisplayOrders = snapshot.displayOrders || {};
    state.practiceSelectedTopicIds = snapshot.selectedTopicIds || [];
    state.practiceReviewMode = snapshot.reviewMode === true;
    state.practiceGrading = snapshot.grading || null;

    const title = document.getElementById("question-render-title");
    const subtitle = document.getElementById("question-render-subtitle");
    const root = document.getElementById("question-render-root");

    if (title && snapshot.title) title.textContent = snapshot.title;
    if (subtitle) subtitle.textContent = snapshot.subtitle || "";
    if (root) root.dataset.theme = state.currentSubject?.subject_id || "default";

    renderPracticeQuestion();
    navigate("questionRender");

    if (broadcast && practiceSyncChannel) {
        practiceSyncChannel.postMessage({
            type: "practice-snapshot-updated",
            snapshot
        });
    }

    return true;
}

if (practiceSyncChannel) {
    practiceSyncChannel.addEventListener("message", event => {
        const message = event.data;
        if (message?.type !== "practice-snapshot-updated" || !message.snapshot) return;

        const incoming = message.snapshot;
        if (incoming.status !== "in_progress") return;
        if (state.practiceSessionId && incoming.sessionId !== state.practiceSessionId) return;

        const incomingUpdatedAt = Number(incoming.updatedAt || incoming.revision || 0);
        if (incomingUpdatedAt <= Number(state.practiceSnapshotUpdatedAt || 0)) return;

        // Chi cap nhat tab dang o man hinh lam bai; tab dang o trang khac
        // se tiep nhan snapshot khi mo lai man hinh lam bai.
        if (pages.questionRender?.classList.contains("active")) {
            applyPracticeSnapshot(incoming, { broadcast: false });
        } else {
            state.practiceSnapshotUpdatedAt = incomingUpdatedAt;
            state.practiceSessionId = incoming.sessionId;
        }
    });
}


const STUDY_PROGRESS_KEY = "webapp_tu_on_bai_progress_v1";

function saveStudyProgress() {
    const progress = {
        page: Object.keys(pages).find(name => pages[name]?.classList.contains("active")) || "subjects",
        subjectId: state.currentSubject?.subject_id || null,
        lessonId: state.currentTopic ? getLessonId(state.currentTopic) : null,
        lessonPath: (state.topicPath || []).map(topic => getLessonId(topic)),
        // Giữ khóa cũ để tương thích tiến trình đã lưu.
        topicId: state.currentTopic ? getLessonId(state.currentTopic) : null,
        topicPath: (state.topicPath || []).map(topic => getLessonId(topic)),

        sectionId: state.studyController?.getCurrentSectionId?.() || null,
        scrollY: window.scrollY || 0,
        savedAt: Date.now()
    };

    try {
        localStorage.setItem(STUDY_PROGRESS_KEY, JSON.stringify(progress));
    } catch (error) {
        console.warn("Không lưu được tiến trình học:", error);
    }
}


function restoreStudyProgress() {
    try {
        const raw = localStorage.getItem(STUDY_PROGRESS_KEY);
        if (!raw) return null;

        const progress = JSON.parse(raw);
        if (!progress || typeof progress !== "object") return null;
        return progress;
    } catch (error) {
        console.warn("Không đọc được tiến trình học:", error);
        return null;
    }
}


function clearStudyProgress() {
    try {
        localStorage.removeItem(STUDY_PROGRESS_KEY);
    } catch (error) {
        console.warn("Không xóa được tiến trình học:", error);
    }
}


function showStatus(message, isError = false) {
    const box = document.getElementById("app-status");
    if (!box) return;
    box.hidden = false;
    box.textContent = message;
    box.className = isError ? "app-status error" : "app-status";
}

function hideStatus() {
    const box = document.getElementById("app-status");
    if (box) box.hidden = true;
}

function renderLoading(container, message) {
    if (!container) return;

    container.innerHTML = `
        <div class="loading-panel" role="status" aria-live="polite">
            <span class="loading-spinner" aria-hidden="true"></span>
            <p>${escapeHTML(message)}</p>
            <small>Vui lòng chờ trong giây lát...</small>
        </div>`;
}

function renderLoadError(container, message, retryAction) {
    if (!container) return;

    container.innerHTML = `
        <div class="loading-panel loading-error" role="alert">
            <div class="loading-error-icon">⚠️</div>
            <p>${escapeHTML(message)}</p>
            <button type="button" class="btn btn-primary"
                data-retry="${escapeHTML(retryAction)}">
                Thử tải lại
            </button>
        </div>`;
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
}

function subjectIcon(subjectId) {
    return ({
        TOAN: "📐",
        VAT_LI: "⚡",
        HOA_HOC: "🧪",
        SINH_HOC: "🧬"
    })[subjectId] || "📘";
}

function renderSubjects() {
    const container = document.getElementById("subject-list");
    container.innerHTML = state.subjects.map(subject => `
        <article class="app-card subject-card" role="button" tabindex="0"
                 data-subject-id="${escapeHTML(subject.subject_id)}">
            <div class="app-icon">${subjectIcon(subject.subject_id)}</div>
            <div class="app-details">
                <h3>${escapeHTML(subject.subject_name)}</h3>
                <p>Chọn để xem danh sách chủ đề ôn tập.</p>
                <span class="btn btn-primary btn-sm">Chọn môn học →</span>
            </div>
        </article>
    `).join("") || `<div class="empty-state">Không có môn học đang hoạt động trong MON_HOC.</div>`;
}

function getLessonId(lesson) {
    return String(lesson?.lesson_id ?? lesson?.topic_id ?? lesson?.id ?? "").trim();
}

function getTopicMap() {
    const topics = state.topicsBySubject[state.currentSubject?.subject_id] || [];
    return new Map(topics.map(lesson => [getLessonId(lesson), lesson]));
}




function getTopicChildren(parentTopicId = "") {
    const topics = state.topicsBySubject[state.currentSubject?.subject_id] || [];
    return topics.filter(topic =>
        String(topic.parent_topic_id || "").trim() === String(parentTopicId || "").trim()
    );
}


function getTopicPath(topic) {
    const topicMap = getTopicMap();
    const path = [];
    let current = topic;
    const seen = new Set();

    while (current && !seen.has(getLessonId(current))) {
        seen.add(getLessonId(current));
        path.unshift(current);
        const parentId = String(current.parent_topic_id || "").trim();
        current = parentId ? topicMap.get(parentId) : null;
    }

    return path;
}


function ensureTopicNavigation() {
    const list = document.getElementById("topic-list");
    if (!list) return null;

    let nav = document.getElementById("topic-tree-nav");
    if (!nav) {
        nav = document.createElement("div");
        nav.id = "topic-tree-nav";
        nav.className = "breadcrumb";
        list.parentNode.insertBefore(nav, list);
    }
    return nav;
}


function renderTopicNavigation() {
    const nav = ensureTopicNavigation();
    if (!nav) return;

    const path = state.topicPath || [];
    const subjectName = state.currentSubject?.subject_name || "Môn học";
    const parts = [
        `<button type="button" class="btn btn-secondary btn-sm" data-topic-path-index="-1">${escapeHTML(subjectName)}</button>`
    ];

    path.forEach((topic, index) => {
        parts.push(`<span aria-hidden="true">›</span>`);
        parts.push(`<button type="button" class="btn btn-secondary btn-sm" data-topic-path-index="${index}">${escapeHTML(topic.topic_name)}</button>`);
    });

    const backButton = path.length
        ? `<button type="button" class="btn btn-secondary btn-sm" data-topic-back>← Quay lại</button>`
        : "";

    nav.innerHTML = `${backButton}<div class="topic-breadcrumb-path">${parts.join(" ")}</div>`;
}

function renderTopics(keyword = "") {
    const container = document.getElementById("topic-list");
    if (!container || !state.currentSubject) return;

    renderTopicNavigation();

    const topics = state.topicsBySubject[state.currentSubject.subject_id] || [];
    const query = String(keyword || "").trim().toLocaleLowerCase("vi");
    const currentParentId = state.topicPath.length
        ? getLessonId(state.topicPath[state.topicPath.length - 1])
        : "";

    let visibleTopics;
    if (query) {
        // Khi tìm kiếm, tìm trên toàn cây chủ đề của môn đang chọn.
        visibleTopics = topics.filter(topic =>
            [topic.topic_name, topic.chapter, topic.keywords, topic.desc]
                .join(" ").toLocaleLowerCase("vi").includes(query)
        );
    } else {
        // Khi không tìm kiếm, chỉ hiển thị các chủ đề con của cấp hiện tại.
        visibleTopics = getTopicChildren(currentParentId);
    }


    container.innerHTML = visibleTopics.map(topic => {
        const hasChildren = topics.some(row =>
            String(row.parent_topic_id || "").trim() === getLessonId(topic)
        );
        const pathLabel = topic.chapter || topic.keywords || "";
        const icon = hasChildren ? "📁" : "📘";
        const actionLabel = hasChildren ? "Mở chủ đề con" : "Vào bài học";

        return `
            <button class="topic-item" type="button"
                    data-topic-id="${escapeHTML(getLessonId(topic))}"
                    data-topic-search-result="${query ? "1" : "0"}"
                    aria-label="${escapeHTML(actionLabel)}: ${escapeHTML(topic.topic_name)}">
                <span>
                    <strong>${icon} ${escapeHTML(topic.topic_name)}</strong>
                    <small class="topic-description">${escapeHTML(pathLabel)}</small>
                </span>
                <span aria-hidden="true">${hasChildren ? "›" : "→"}</span>
            </button>
        `;
    }).join("") || `<div class="empty-state">${query ? "Không tìm thấy chủ đề phù hợp." : "Chưa có chủ đề ở cấp này."}</div>`;
}


// THAY RIÊNG hàm selectSubject(subjectId) hiện tại bằng hàm này.
async function selectSubject(subjectId) {
    const subject = state.subjects.find(row => row.subject_id === subjectId);
    if (!subject) return;

    state.currentSubject = subject;
    state.currentTopic = null;
	 saveStudyProgress();
	state.topicPath = [];

    document.getElementById("topic-page-title").textContent =
        `② CHỌN CHỦ ĐỀ · ${subject.subject_name}`;
    document.getElementById("topic-search").value = "";

    // Chuyển sang màn hình chủ đề để loading hiển thị ngay trong khung danh sách.
    navigate("topics");

    const topicList = document.getElementById("topic-list");

    if (!state.topicsBySubject[subjectId]) {
        const cacheKey = `topics:${subjectId}`;
        const CACHE_TTL_48H = 48 * 60 * 60 * 1000;
        let cachedTopics = null;

        try {
            cachedTopics = await CacheManager.get(cacheKey);
        } catch (cacheError) {
            console.warn("Không đọc được cache chủ đề:", cacheError);
        }

        if (Array.isArray(cachedTopics) && cachedTopics.length > 0) {
            state.topicsBySubject[subjectId] = cachedTopics;
            console.info(`Cache chủ đề: dùng dữ liệu đã lưu (${subjectId}).`);
        } else {
            renderLoading(
                topicList,
                `Đang tải danh sách chủ đề môn ${subject.subject_name}...`
            );

            try {
                const freshTopics = await fetchTopics(subjectId);
                state.topicsBySubject[subjectId] = freshTopics;

                try {
                    await CacheManager.set(cacheKey, freshTopics, CACHE_TTL_48H);
                    console.info(`Cache chủ đề: đã lưu mới (${subjectId}, 48 giờ).`);
                } catch (cacheError) {
                    console.warn("Không lưu được cache chủ đề:", cacheError);
                }
            } catch (error) {
                if (topicList) {
                    topicList.innerHTML = `
                        <div class="empty-state">
                            Không tải được danh sách chủ đề.
                            <p>${escapeHTML(error.message)}</p>
                        </div>`;
                }
                showStatus("Không tải được danh sách chủ đề.", true);
                return;
            }
        }
    }



    renderTopics();
    hideStatus();
}

function handleTopicSelection(topicId, isSearchResult = false) {
    const topics = state.topicsBySubject[state.currentSubject?.subject_id] || [];
    const topic = topics.find(row => getLessonId(row) === String(topicId));
    if (!topic) return;

    const hasChildren = topics.some(row =>
        String(row.parent_topic_id || "").trim() === getLessonId(topic)
    );

    if (hasChildren) {
        state.topicPath = isSearchResult ? getTopicPath(topic) : [...state.topicPath, topic];
		saveStudyProgress();

        const searchInput = document.getElementById("topic-search");
        if (searchInput) searchInput.value = "";
        renderTopics();
        hideStatus();
        return;
    }


    // Chủ đề không có con được coi là bài học cuối cùng.
    selectTopic(getLessonId(topic));
}

function resetPracticeViewForNewTopic() {
    const panel = document.getElementById("practice-scope-panel");
    const modeGrid = document.querySelector("#page-practice .mode-grid");
    const list = document.getElementById("practice-scope-list");
    const summary = document.getElementById("practice-scope-summary");
    const message = document.getElementById("mode-message");

    if (panel) panel.hidden = true;
    if (modeGrid) modeGrid.hidden = false;

    if (list) list.innerHTML = "";
    if (summary) summary.textContent = "";
    if (message) message.textContent = "";

    state.practicePendingMode = null;
    state.practiceSelectedTopicIds = [];
    state.practiceQuestions = [];
    state.practiceAnswers = {};
    state.practiceQuestionIndex = 0;
    state.practiceDisplayOrders = {};

    // Không giữ lời hứa tải ngân hàng của chủ đề trước.
    state.questionLoadPromise = null;
    state.questionLoadTopicId = null;
}


async function selectTopic(topicId) {
    const topics = state.topicsBySubject[state.currentSubject?.subject_id] || [];
    const topic = topics.find(row => getLessonId(row) === String(topicId));
    if (!topic) return;

	resetPracticeViewForNewTopic();

    state.currentTopic = topic;
	saveStudyProgress();


    // Chuyển ngay sang màn hình bài học để người dùng thấy trạng thái tải.
    navigate("lesson");

    document.getElementById("lesson-title").textContent = topic.topic_name;
    document.getElementById("lesson-subtitle").textContent =
        `${state.currentSubject.subject_name} · ${topic.chapter || ""}`;

    renderLoading(
        document.getElementById("lesson-body"),
        `Đang tải nội dung "${topic.topic_name}" từ Google Drive...`
    );

    document.getElementById("lesson-nav").innerHTML = "";
	const questionCountElement = document.getElementById("question-count");
	if (questionCountElement) {
		questionCountElement.textContent = "Đang tải câu hỏi...";
	}

    try {
        const lessonId = getLessonId(topic);
        const cacheKey = `lesson:knowledge:${lessonId}`;

        let knowledgeData = null;

        // Đọc cache trước. Cache lỗi không chặn việc học.
        try {
            knowledgeData = await CacheManager.get(cacheKey);
        } catch (cacheError) {
            console.warn("Không đọc được cache kiến thức:", cacheError);
        }

        if (!knowledgeData) {
            knowledgeData = await fetchTopicKnowledge(lessonId);

            try {
                await CacheManager.set(cacheKey, knowledgeData);
                console.info(`Đã cache kiến thức bài: ${topic.topic_name}`);
            } catch (cacheError) {
                console.warn("Không lưu được cache kiến thức:", cacheError);
            }
        } else {
            console.info(`Đã sử dụng cache kiến thức bài: ${topic.topic_name}`);
        }

        // Render kiến thức ngay, không chờ ngân hàng câu hỏi.
        const data = {
            ...knowledgeData,
            questions: [],
            questionCounts: {},
            questionAvailable: 0,
            questionLoadError: ""
        };
        state.currentTopicData = data;

        state.studyController = renderStudyLesson({
            data,
            navElement: document.getElementById("lesson-nav"),
            contentElement: document.getElementById("lesson-body"),
            questionCountElement: document.getElementById("question-count")
        });


        const savedProgress = restoreStudyProgress();
        if (savedProgress?.sectionId) {
            state.studyController.selectSection(savedProgress.sectionId);
        }
        saveStudyProgress();


        document.getElementById("practice-subtitle").textContent =
            `Chủ đề: ${topic.topic_name}`;
        hideStatus();


        // Tải câu hỏi ở nền; không chặn phần kiến thức.
        state.questionLoadTopicId = lessonId;

		state.questionLoadPromise = fetchTopicQuestions(lessonId)
			.then(questionData => {
				Object.assign(data, questionData);
				state.currentTopicData = data;
				state.studyController?.updateQuestionData?.(questionData);

				if (questionData.questionLoadError) {
					showStatus(
						"Kiến thức đã hiển thị. Lưu ý: " + questionData.questionLoadError,
						true
					);
				}
				return questionData;
			})
			.catch(error => {
				console.warn("Lỗi tải câu hỏi nền:", error);
				showStatus("Kiến thức đã hiển thị, nhưng chưa tải được câu hỏi.", true);
				return { questions: [], questionLoadError: error?.message || "Lỗi tải câu hỏi" };
			});



    } catch (error) {
        renderLoadError(
            document.getElementById("lesson-body"),
            "Không tải được dữ liệu bài học: " + error.message,
            "lesson"
        );
        showStatus("Không tải được dữ liệu bài học.", true);
    }


}

function getMultiReviewLeafTopics() {
    const topics = state.topicsBySubject[state.currentSubject?.subject_id] || [];
    return topics.filter(topic => !topics.some(row =>
        String(row.parent_topic_id || "").trim() === getLessonId(topic)
    ));
}


function getVisibleMultiReviewTopics(keyword = "") {
    const leaves = getMultiReviewLeafTopics();
    const query = String(keyword || "").trim().toLocaleLowerCase("vi");

    return leaves.filter(topic =>
        [topic.topic_name, topic.chapter, topic.keywords, topic.desc,
         getTopicPath(topic).map(item => item.topic_name).join(" ")]
            .join(" ").toLocaleLowerCase("vi").includes(query)
    );
}


function renderMultiReviewTopics(keyword = "") {
    const container = document.getElementById("multi-review-list");
    if (!container || !state.currentSubject) return;

    const query = String(keyword || "").trim();
    const visible = getVisibleMultiReviewTopics(query);

    container.innerHTML = visible.map(topic => {
        const lessonId = getLessonId(topic);
        const checked = state.multiReviewSelected.has(lessonId);

        const path = getTopicPath(topic).map(item => item.topic_name).join(" › ");
        const id = `multi-review-${lessonId}`;

        return `
            <div class="multi-review-row">
                <input type="checkbox" id="${escapeHTML(id)}"
                    data-multi-review-topic="${escapeHTML(lessonId)}"

                    ${checked ? "checked" : ""}>
                <label for="${escapeHTML(id)}">
                    <strong>📘 ${escapeHTML(topic.topic_name)}</strong>
                    <small class="multi-review-path">${escapeHTML(path)}</small>
                </label>
            </div>`;
    }).join("") || `<div class="empty-state">${query ? "Không tìm thấy bài học phù hợp." : "Môn học chưa có bài học."}</div>`;

    updateMultiReviewSelectionUI();
}




function updateMultiReviewSelectionUI() {
    const count = state.multiReviewSelected.size;
    const countLabel = document.getElementById("multi-review-count");
    const continueButton = document.getElementById("multi-review-continue");
    if (countLabel) countLabel.textContent = `Đã chọn: ${count} bài`;
    if (continueButton) {
        continueButton.disabled = count === 0;
        continueButton.textContent = `Tiếp tục (${count} bài đã chọn)`;
    }
}


function openMultiReviewPage() {
    if (!state.currentSubject) return;
    state.multiReviewSelected.clear();
    const subtitle = document.getElementById("multi-review-subtitle");
    if (subtitle) subtitle.textContent = `Môn ${state.currentSubject.subject_name} — chọn các bài muốn ôn.`;
    const search = document.getElementById("multi-review-search");
    if (search) search.value = "";
    const message = document.getElementById("multi-review-message");
    if (message) message.textContent = "";
    renderMultiReviewTopics();
    navigate("multiReview");
}

function getQuestionInteraction(question) {
    let interaction = question?.interaction
        ?? question?.interaction_json
        ?? question?.interactionJson
        ?? {};
    if (typeof interaction === "string") {
        try {
            interaction = JSON.parse(interaction);
        } catch (_) {
            interaction = {};
        }
    }
    return interaction && typeof interaction === "object" ? interaction : {};
}

function typesetQuestionMath(root) {
    if (!root || !window.MathJax) return;

    const mathJax = window.MathJax;

    const render = () => {
        if (!root.isConnected || !mathJax.typesetPromise) return;

        try {
            if (mathJax.typesetClear) {
                mathJax.typesetClear([root]);
            }
            mathJax.typesetPromise([root]).catch(error => {
                console.warn("MathJax render câu hỏi thất bại:", error);
            });
        } catch (error) {
            console.warn("Không thể khởi chạy MathJax:", error);
        }
    };

    // MathJax có thể chưa hoàn tất khởi tạo khi module JS chạy.
    if (mathJax.startup && mathJax.startup.promise) {
        mathJax.startup.promise.then(render).catch(error => {
            console.warn("MathJax startup lỗi:", error);
        });
    } else {
        render();
    }
}





function getPracticeAnswer(question) {
    const id = String(question?.question_id ?? question?.id ?? state.practiceQuestionIndex);
    if (!state.practiceAnswers[id]) state.practiceAnswers[id] = {};
    return state.practiceAnswers[id];
}

function normalizeCorrectList(value) {
    if (Array.isArray(value)) return value.map(String);
    if (value == null || value === "") return [];
    return [String(value)];
}


function compareTextAnswer(value, accepted, config = {}) {
    let actual = String(value ?? "");
    const trim = config.trim !== false;
    const caseSensitive = config.case_sensitive === true;
    if (trim) actual = actual.trim();
    if (!caseSensitive) actual = actual.toLocaleLowerCase("vi");

    return normalizeCorrectList(accepted).some(item => {
        let expected = String(item ?? "");
        if (trim) expected = expected.trim();
        if (!caseSensitive) expected = expected.toLocaleLowerCase("vi");
        return actual === expected;
    });
}


function scoreOneQuestion(question, studentAnswer) {
    const interaction = getQuestionInteraction(question);
    const type = String(interaction.type || question.question_type || "");
    const answerKey = interaction.answer || {};
    let earned = 0;
    let total = 0;
    const details = [];

    if (type === "single_choice") {
        const correct = normalizeCorrectList(answerKey.correct);
        total = 1;
        earned = correct.includes(String(studentAnswer.selected?.[0] ?? "")) ? 1 : 0;
        details.push({ label: "Lựa chọn", correct: earned === 1 });
    } else if (type === "multiple_choice") {
        const correct = normalizeCorrectList(answerKey.correct);
        const selected = normalizeCorrectList(studentAnswer.selected);
        total = Math.max(correct.length, 1);
        const right = selected.filter(id => correct.includes(id)).length;
        const wrong = selected.filter(id => !correct.includes(id)).length;
        earned = Math.max(0, Math.min(total, right - wrong));
        details.push({ label: "Lựa chọn", correct: earned === total });
    } else if (type === "true_false") {
        const statements = Array.isArray(interaction.statements) ? interaction.statements : [];
        total = statements.length;
        statements.forEach(statement => {
            const id = String(statement.id);
            const hasValue = Object.prototype.hasOwnProperty.call(studentAnswer.values || {}, id);
            const isCorrect = hasValue && studentAnswer.values[id] === statement.correct;
            if (isCorrect) earned++;
            details.push({ label: `Mệnh đề ${id}`, correct: isCorrect });
        });
    } else if (type === "number") {
        total = 1;
        const expected = Number(answerKey.value);
        const actual = Number(studentAnswer.value);
        const tolerance = Math.abs(Number(answerKey.tolerance ?? interaction.tolerance ?? 0));
        const isCorrect = studentAnswer.value !== "" && Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) <= tolerance;
        earned = isCorrect ? 1 : 0;
        details.push({ label: "Giá trị số", correct: isCorrect });
    } else if (type === "fill_blank") {
        const blanks = Array.isArray(interaction.blanks) ? interaction.blanks : [];
        if (blanks.length) {
            total = blanks.length;
            blanks.forEach(blank => {
                const actual = studentAnswer.values?.[blank.id] ?? "";
                const isCorrect = compareTextAnswer(actual, blank.accepted_answers, blank);
                if (isCorrect) earned++;
                details.push({ label: `Ô ${blank.id}`, correct: isCorrect });
            });
        } else {
            total = 1;
            const accepted = answerKey.accepted_answers || answerKey.correct || answerKey.value;
            const isCorrect = compareTextAnswer(studentAnswer.text, accepted, interaction);
            earned = isCorrect ? 1 : 0;
            details.push({ label: "Nội dung", correct: isCorrect });
        }
    } else if (type === "ordering") {
        const correctOrder = normalizeCorrectList(answerKey.correct_order);
        const actualOrder = normalizeCorrectList(studentAnswer.order);
        total = correctOrder.length;
        correctOrder.forEach((id, index) => {
            const isCorrect = actualOrder[index] === id;
            if (isCorrect) earned++;
            details.push({ label: `Vị trí ${index + 1}`, correct: isCorrect });
        });
    } else if (type === "matching") {
        const pairs = Array.isArray(answerKey.pairs) ? answerKey.pairs : [];
        const selectedPairs = studentAnswer.pairs || {};
        total = pairs.length;
        pairs.forEach(pair => {
            const isCorrect = String(selectedPairs[pair.a] ?? "") === String(pair.b);
            if (isCorrect) earned++;
            details.push({ label: "Cặp ghép", correct: isCorrect });
        });
    }

    const percent = total ? Math.round(earned / total * 10000) / 100 : 0;
    return {
        questionId: String(question.question_id ?? question.id ?? ""),
        type, earned, total, percent, details
    };
}


function gradePractice() {
    const questions = state.practiceQuestions || [];
    const results = questions.map(question => scoreOneQuestion(question, getPracticeAnswer(question)));
    const graded = results.filter(result => result.total > 0);
    const totalEarned = graded.reduce((sum, result) => sum + result.earned, 0);
    const totalPossible = graded.reduce((sum, result) => sum + result.total, 0);
    const score100 = totalPossible ? Math.round(totalEarned / totalPossible * 10000) / 100 : 0;
    return { results, totalEarned, totalPossible, score100, questionCount: questions.length, gradedCount: graded.length };
}


function renderPracticeResults(grading) {
    const root = document.getElementById("question-render-root");
    if (!root) return;
    const resultRows = grading.results.map((result, index) => `
        <div class="grading-result-row">
            <div class="grading-result-head"><strong>Câu ${index + 1}</strong><span>${result.earned}/${result.total} · ${result.percent}%</span></div>
            <div class="grading-result-track"><div style="width:${result.percent}%"></div></div>
            <div class="grading-result-details">${result.details.map(detail => `<span class="grading-detail ${detail.correct ? "is-correct" : "is-wrong"}">${escapeHTML(detail.label)}: ${detail.correct ? "Đúng" : "Sai"}</span>`).join("")}</div>
        </div>`).join("");
    root.innerHTML = `
        <div class="grading-summary">
            <h2>Kết quả tự học</h2>
            <div class="grading-score">${grading.score100}<small>/100</small></div>
            <p>Đúng ${grading.totalEarned}/${grading.totalPossible} đơn vị điểm · ${grading.gradedCount}/${grading.questionCount} câu có đáp án chấm được</p>
            <p id="practice-save-status" aria-live="polite">Đang lưu nhật ký cá nhân...</p>
            <button type="button" class="btn btn-secondary" data-grading-review>← Xem lại câu hỏi</button>
        </div>
        <div class="grading-results-list">${resultRows}</div>
        <button type="button" class="btn btn-primary" data-grading-retry>Làm lại bài</button>`;
}


async function savePracticeSession(grading) {
    const questions = state.practiceQuestions || [];
    const resultById = new Map(grading.results.map(result => [result.questionId, result]));
    const sessionQuestions = questions.map((question, index) => {
        const id = String(question.question_id ?? question.id ?? index);
        const result = resultById.get(id) || grading.results[index];
        const interaction = getQuestionInteraction(question);
        return {
            question_id: id,
            question_type: result?.type || interaction.type || question.question_type || "unknown",
            knowledge_id: question.knowledge_id || question.knowledgeId || null,
            earned: result?.earned || 0,
            total: result?.total || 0,
            correct: Boolean(result && result.total > 0 && result.earned === result.total),
            difficulty: question.difficulty || question.level || null
        };
    });


    const session = {
        owner_id: "local",
        created_at: Date.now(),
        subject_id: state.currentSubject?.subject_id,
        topic_id: state.currentTopic?.topic_id,
        subject_name: state.currentSubject?.subject_name || "",
        topic_name: state.currentTopic?.topic_name || "",
        mode: state.practiceMode || "practice",
        score_percent: grading.score100,
        earned: grading.totalEarned,
        total: grading.totalPossible,
        question_count: grading.questionCount,
        graded_count: grading.gradedCount,
        questions: sessionQuestions
    };

    const status = document.getElementById("practice-save-status");
    try {
        await StatsManager.recordSession(session);
        if (status) status.textContent = "✓ Đã lưu nhật ký luyện tập trên thiết bị này.";
    } catch (error) {
        console.error("Lưu nhật ký luyện tập thất bại:", error);
        if (status) status.textContent = "⚠ Không lưu được nhật ký. Kết quả vẫn đang hiển thị.";
    }
}



function getQuestionType(question, interaction) {
    return String(interaction?.type || question?.question_type || "").trim();
}


function shufflePracticeItems(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

function getPracticeDisplayItems(question, key, items) {
    const questionId = String(question.question_id ?? question.id ?? state.practiceQuestionIndex);
    const cacheKey = `${questionId}:${key}`;
    state.practiceDisplayOrders = state.practiceDisplayOrders || {};

    let ids = state.practiceDisplayOrders[cacheKey];
    if (!Array.isArray(ids)) {
        ids = shufflePracticeItems(items).map(item => String(item.id));
        state.practiceDisplayOrders[cacheKey] = ids;
    }

    const itemMap = new Map(items.map(item => [String(item.id), item]));
    const ordered = ids.map(id => itemMap.get(String(id))).filter(Boolean);

    // Bổ sung item mới nếu dữ liệu câu hỏi thay đổi trong lúc phiên đang chạy.
    const seen = new Set(ordered.map(item => String(item.id)));
    items.forEach(item => {
        if (!seen.has(String(item.id))) ordered.push(item);
    });

    return ordered;
}


function renderQuestionBody(question, interaction, answer) {
    const type = interaction.type || question.type || question.question_type || "";
	const matchingMode = interaction.matching_mode || "one_to_one";

    const esc = escapeHTML;

    if (type === "single_choice" || type === "multiple_choice") {
        const sourceOptions = Array.isArray(interaction.options) ? interaction.options : [];
        const options = getPracticeDisplayItems(question, "options", sourceOptions);

        const selected = Array.isArray(answer.selected) ? answer.selected : [];
        const inputType = type === "single_choice" ? "radio" : "checkbox";
        return `<div class="question-options">
            ${options.map(option => {
                // Chỉ làm sạch nội dung hiển thị; giữ nguyên option.id để chấm điểm.
                const displayText = String(option.text || "").replace(/^\s*[A-FＡ-Ｆ]\s*[.)、:：-]\s*/i, "");
                return `
                <label class="question-option">
                    <input type="${inputType}" name="question-${esc(question.question_id ?? question.id ?? state.practiceQuestionIndex)}"
                        data-question-answer="option" data-option-id="${esc(option.id)}"
                        ${selected.includes(String(option.id)) ? "checked" : ""}>
                    <span>${esc(displayText)}</span>
                </label>`;
            }).join("")}
        </div>`;
    }


    if (type === "true_false") {
        const sourceStatements = Array.isArray(interaction.statements) ? interaction.statements : [];
		const statements = getPracticeDisplayItems(question, "statements", sourceStatements);

        const values = answer.values || {};
        return `<div class="question-statements">
            ${statements.map((statement, index) => `
                <div class="question-statement">
                    <div><strong>${index + 1}.</strong> ${esc(statement.text)}</div>
                    <div class="question-tf-controls">
                        <label><input type="radio" name="tf-${esc(question.question_id ?? question.id ?? state.practiceQuestionIndex)}-${esc(statement.id)}"

                            data-question-answer="tf" data-statement-id="${esc(statement.id)}" value="true"
                            ${values[statement.id] === true ? "checked" : ""}> Đúng</label>
                        <label><input type="radio" name="tf-${esc(question.question_id ?? question.id ?? state.practiceQuestionIndex)}-${esc(statement.id)}"
                            data-question-answer="tf" data-statement-id="${esc(statement.id)}" value="false"
                            ${values[statement.id] === false ? "checked" : ""}> Sai</label>
                    </div>
                </div>`).join("")}
        </div>`;
    }


    if (type === "number") {
        return `<div class="question-number-answer">
            <input type="number" step="any" data-question-answer="number"
                value="${esc(answer.value ?? "")}" placeholder="Nhập đáp án số">
            ${interaction.unit ? `<span class="question-unit">${esc(interaction.unit)}</span>` : ""}
        </div>`;
    }


    if (type === "fill_blank") {
        const blanks = Array.isArray(interaction.blanks) ? interaction.blanks : [];
        let text = String(interaction.text || question.question_text || question.q || question.text || "");

        if (!blanks.length) {
            return `<div class="question-fill-content">
                ${text}
                <textarea class="question-fill-text" data-question-answer="fill-text"
                    rows="2" placeholder="Nhập câu trả lời">${esc(answer.text ?? "")}</textarea>
            </div>`;
        }

        let blankIndex = 0;
        text = text.replace(/\{\{BLANK\d+\}\}|_{3,}(?:\s*\(BLANK\d+\))?|\[\[.*?\]\]|BLANK\d+/gi, (marker) => {

            if (blankIndex >= blanks.length) return marker;

            const blank = blanks[blankIndex];
            const index = blankIndex++;
            const value = answer.values?.[blank.id] ?? "";

            return `<input class="question-blank-input" data-question-answer="blank"
                data-blank-id="${esc(blank.id)}" value="${esc(value)}" aria-label="Ô trống ${index + 1}">`;
        });

        return `<div class="question-fill-content">${text}</div>`;


    }


    if (type === "ordering") {
        const items = Array.isArray(interaction.items) ? interaction.items : [];
		const displayItems = getPracticeDisplayItems(question, "ordering-items", items);

        // Chế độ kéo đáp án vào các chỗ trống trong đoạn văn
        if (interaction.mode === "drag_drop_fill") {
            const passage = String(interaction.passage || "");
            answer.slots = answer.slots || {};
            const itemMap = Object.fromEntries(items.map(item => [String(item.id), item]));
            const usedIds = Object.values(answer.slots).map(String);

            const passageHtml = passage.replace(/\{\{([^}]+)\}\}/g, (match, rawId) => {
                const slotId = String(rawId).trim();
                const chosenId = answer.slots[slotId] ? String(answer.slots[slotId]) : "";
                const chosenItem = itemMap[chosenId];
                return `<span class="ordering-drop-slot" data-order-slot="${esc(slotId)}" tabindex="0" aria-label="Ô trống ${esc(slotId)}">
                    ${chosenItem ? `<span class="ordering-slot-filled" data-order-slot-remove="${esc(slotId)}">${esc(chosenItem.text)} <button type="button" data-order-slot-remove="${esc(slotId)}" aria-label="Bỏ đáp án">×</button></span>` : `<span class="ordering-slot-placeholder">Thả đáp án vào đây</span>`}
                </span>`;
            });

            return `<div class="ordering-drag-fill">
                <div class="ordering-passage">${passageHtml}</div>
                <div class="ordering-word-bank-label">Các đáp án</div>
                <div class="ordering-word-bank">
                    ${displayItems.map(item => {
                        const id = String(item.id);
                        const isUsed = usedIds.includes(id);
						return `<button type="button" class="ordering-draggable-item ${isUsed ? "used" : ""}" draggable="false" data-order-drag-item="${esc(id)}" ${isUsed ? "disabled" : ""}>${esc(item.text)}</button>`;
                    }).join("")}
                </div>
                <button type="button" class="btn btn-secondary ordering-reset" data-order-fill-reset>Làm lại</button>
            </div>`;
        }


        // Chế độ sắp xếp thứ tự truyền thống (giữ nguyên)
        const order = Array.isArray(answer.order) && answer.order.length
			? answer.order
			: displayItems.map(item => String(item.id));

        const itemMap = Object.fromEntries(items.map(item => [String(item.id), item]));
        answer.order = order.filter(id => itemMap[id]);
        items.forEach(item => {
            if (!answer.order.includes(String(item.id))) answer.order.push(String(item.id));
        });
        return `<ol class="question-order-list">
            ${answer.order.map((id, index) => `
                <li class="question-order-item">
                    <span>${esc(itemMap[id]?.text ?? id)}</span>
                    <div class="question-order-actions">
                        <button type="button" data-order-move="up" data-order-index="${index}" ${index === 0 ? "disabled" : ""} aria-label="Di chuyển lên">↑</button>
                        <button type="button" data-order-move="down" data-order-index="${index}" ${index === answer.order.length - 1 ? "disabled" : ""} aria-label="Di chuyển xuống">↓</button>
                    </div>
                </li>`).join("")}
        </ol>`;
    }




    if (type === "matching") {
        const sourceGroupA = Array.isArray(interaction.group_a) ? interaction.group_a : [];
        const sourceGroupB = Array.isArray(interaction.group_b) ? interaction.group_b : [];
        const groupA = getPracticeDisplayItems(question, "matching-group-a", sourceGroupA);
        const groupB = getPracticeDisplayItems(question, "matching-group-b", sourceGroupB);

        const pairs = answer.pairs || {};
        const selectedA = answer.selectedA ?? "";
        const usedB = new Set(Object.values(pairs).map(String));
        return `<div class="matching-board" data-matching-board>
            <svg class="matching-lines" aria-hidden="true"></svg>
            <div class="matching-column matching-column-a">
                <div class="matching-column-title">Cột A</div>
                ${groupA.map(item => `<button type="button" class="matching-item matching-item-a ${String(selectedA) === String(item.id) ? "is-selected" : ""} ${pairs[item.id] ? "is-paired" : ""}" data-matching-a="${esc(item.id)}">${esc(item.text)}</button>`).join("")}
            </div>
            <div class="matching-column matching-column-b">
                <div class="matching-column-title">Cột B</div>
                ${groupB.map(option => `<button type="button" class="matching-item matching-item-b ${usedB.has(String(option.id)) ? "is-paired" : ""}" data-matching-b="${esc(option.id)}">${esc(option.text)}</button>`).join("")}
            </div>
        </div>`;
    }





    return `<div class="question-type-unsupported">Chưa hỗ trợ hiển thị dạng câu hỏi: ${esc(type || "không xác định")}</div>`;
}

// XEM LẠI CÂU TRẢ LỜI
function renderPracticeAnswerReview(question, interaction, answer) {
    const esc = escapeHTML;
    const type = String(interaction.type || question.type || question.question_type || "");
    const answerKey = interaction.answer || {};
    const rows = [];
    const formatValue = value => value === true ? "Đúng" : value === false ? "Sai" : String(value ?? "Chưa trả lời");

    if (type === "single_choice" || type === "multiple_choice") {
        const options = Array.isArray(interaction.options) ? interaction.options : [];
        const selected = (answer.selected || []).map(String);
        const correct = normalizeCorrectList(answerKey.correct);
        options.forEach(option => {
            const id = String(option.id);
            const isSelected = selected.includes(id);
            const isCorrect = correct.includes(id);
            if (isSelected || isCorrect) {
                rows.push(`<div class="practice-review-answer-row ${isCorrect ? "is-correct" : "is-wrong"}">
                    <strong>${isCorrect ? "Đáp án đúng" : "Bạn đã chọn"}:</strong> ${esc(option.text || id)}
                    ${isSelected && isCorrect ? " · Bạn chọn đúng" : isSelected && !isCorrect ? " · Bạn chọn sai" : ""}
                </div>`);
            }
        });
        if (!rows.length) rows.push(`<div class="practice-review-answer-row">Bạn chưa chọn đáp án. Đáp án đúng: ${correct.map(id => esc(options.find(option => String(option.id) === id)?.text || id)).join(", ") || "Chưa có dữ liệu"}</div>`);
    } else if (type === "true_false") {
        (interaction.statements || []).forEach((statement, index) => {
            const id = String(statement.id);
            const hasAnswer = Object.prototype.hasOwnProperty.call(answer.values || {}, id);
            const student = hasAnswer ? answer.values[id] : null;
            const correct = statement.correct;
            const isCorrect = hasAnswer && student === correct;
            rows.push(`<div class="practice-review-answer-row ${isCorrect ? "is-correct" : "is-wrong"}">
                <strong>${esc(statement.text || `Mệnh đề ${index + 1}`)}</strong>
                <div>Bạn trả lời: ${esc(formatValue(student))}</div>
                <div>Đáp án đúng: ${esc(formatValue(correct))}</div>
            </div>`);
        });
    } else if (type === "number") {
        rows.push(`<div class="practice-review-answer-row"><div>Bạn trả lời: <strong>${esc(answer.value ?? "Chưa trả lời")}</strong></div><div>Đáp án: <strong>${esc(answerKey.value ?? "Chưa có dữ liệu")}</strong>${interaction.unit ? ` ${esc(interaction.unit)}` : ""}</div></div>`);
    } else if (type === "fill_blank") {
        const blanks = Array.isArray(interaction.blanks) ? interaction.blanks : [];
        if (blanks.length) {
            blanks.forEach((blank, index) => {
                const student = answer.values?.[blank.id] ?? "";
                const accepted = normalizeCorrectList(blank.accepted_answers);
                const isCorrect = compareTextAnswer(student, accepted, blank);
                rows.push(`<div class="practice-review-answer-row ${isCorrect ? "is-correct" : "is-wrong"}"><strong>Ô ${index + 1}</strong><div>Bạn trả lời: ${esc(student || "Chưa trả lời")}</div><div>Đáp án chấp nhận: ${accepted.map(esc).join(" / ") || "Chưa có dữ liệu"}</div></div>`);
            });
        } else {
            const accepted = normalizeCorrectList(answerKey.accepted_answers || answerKey.correct || answerKey.value);
            rows.push(`<div class="practice-review-answer-row"><div>Bạn trả lời: ${esc(answer.text || "Chưa trả lời")}</div><div>Đáp án chấp nhận: ${accepted.map(esc).join(" / ") || "Chưa có dữ liệu"}</div></div>`);
        }
    } else if (type === "ordering") {
        const items = interaction.items || [];
        const itemMap = new Map(items.map(item => [String(item.id), String(item.text || item.id)]));
        const studentOrder = normalizeCorrectList(answer.order);
        const correctOrder = normalizeCorrectList(answerKey.correct_order);
        rows.push(`<div class="practice-review-answer-row"><strong>Thứ tự bạn đã sắp xếp:</strong><ol>${studentOrder.map(id => `<li>${esc(itemMap.get(id) || id)}</li>`).join("") || "<li>Chưa sắp xếp</li>"}</ol></div>`);
        rows.push(`<div class="practice-review-answer-row is-correct"><strong>Thứ tự đúng:</strong><ol>${correctOrder.map(id => `<li>${esc(itemMap.get(id) || id)}</li>`).join("") || "<li>Chưa có dữ liệu</li>"}</ol></div>`);
    } else if (type === "matching") {
        const groupA = interaction.group_a || [];
        const groupB = interaction.group_b || [];
        const aMap = new Map(groupA.map(item => [String(item.id), String(item.text || item.id)]));
        const bMap = new Map(groupB.map(item => [String(item.id), String(item.text || item.id)]));
        const studentPairs = answer.pairs || {};
        const correctPairs = answerKey.pairs || [];
        correctPairs.forEach(pair => {
            const studentB = studentPairs[pair.a];
            const isCorrect = String(studentB ?? "") === String(pair.b);
            rows.push(`<div class="practice-review-answer-row ${isCorrect ? "is-correct" : "is-wrong"}"><div><strong>${esc(aMap.get(String(pair.a)) || pair.a)}</strong> → ${esc(bMap.get(String(studentB)) || (studentB ? studentB : "Chưa ghép"))}</div><div>Đáp án đúng: ${esc(bMap.get(String(pair.b)) || pair.b)}</div></div>`);
        });
    }

    const explanation = interaction.explanation || question.explanation || question.solution || "";
    return `<section class="practice-review-feedback" aria-label="Đối chiếu câu trả lời">
        <h4>Đối chiếu câu trả lời</h4>
        ${rows.join("") || `<p>Chưa có dữ liệu đáp án để đối chiếu cho dạng câu hỏi này.</p>`}
        ${explanation ? `<div class="practice-review-explanation"><strong>Giải thích:</strong> ${esc(explanation)}</div>` : ""}
    </section>`;
}



function renderPracticeQuestion() {
    const questions = state.practiceQuestions || [];

    const root = document.getElementById("question-render-root");
    if (!root || !questions.length) return;

    const index = Math.max(0, Math.min(state.practiceQuestionIndex, questions.length - 1));
    state.practiceQuestionIndex = index;
    const question = questions[index];
    const interaction = getQuestionInteraction(question);
	
	const answer = getPracticeAnswer(question);
	const reviewMode = state.practiceReviewMode === true;

    const typeLabel = interaction.type || question.type || question.question_type || "Câu hỏi";
    const answered = Object.keys(answer).length > 0;

    root.innerHTML = `
        <div class="question-render-shell">
            <div class="question-render-progress">
                <div class="question-render-progress-label">Câu ${index + 1}/${questions.length}</div>
                <div class="question-render-progress-track"><div style="width:${((index + 1) / questions.length) * 100}%"></div></div>
            </div>
            <div class="question-render-card">
                <div class="question-render-meta"><span>${escapeHTML(typeLabel)}</span><span>${answered ? "Đã nhập câu trả lời" : "Chưa trả lời"}</span></div>
                ${String(typeLabel).toLowerCase() === "fill_blank" ? "" : `<h3 class="question-render-question">${escapeHTML(question.question_text || question.q || question.text || "")}</h3>`}
                ${question.image_url || question.image_path || question.image ? `<div class="question-render-image"><img src="${escapeHTML(question.image_url || question.image_path || question.image)}" alt="${escapeHTML(question.image_alt || "Hình minh họa câu hỏi")}"></div>` : ""}

                ${reviewMode
					? `<fieldset class="practice-review-locked" disabled>${renderQuestionBody(question, interaction, answer)}</fieldset>
					   ${renderPracticeAnswerReview(question, interaction, answer)}`
					: renderQuestionBody(question, interaction, answer)}


            </div>
            <div class="question-render-nav">
				<button type="button" class="btn btn-secondary" data-question-prev ${index === 0 ? "disabled" : ""} ${index === 0 ? "disabled" : ""}>← Câu trước</button>
				<span>${index + 1} / ${questions.length}</span>
				<button type="button" class="btn btn-primary" data-question-next ${index === questions.length - 1 ? "disabled" : ""} ${index === questions.length - 1 ? "disabled" : ""}>Câu sau →</button>
			</div>
			${reviewMode ? `<div class="question-render-submit"><button type="button" class="btn btn-secondary" data-grading-back>← Quay lại kết quả</button></div>` : ""}

            <div class="question-render-index" aria-label="Danh sách câu hỏi">
                ${questions.map((item, i) => {
                    const id = String(item.question_id ?? item.id ?? i);
                    const hasAnswer = Object.keys(state.practiceAnswers[id] || {}).length > 0;
                    return `<button type="button" data-question-index="${i}" class="${i === index ? "active" : ""} ${hasAnswer ? "answered" : ""}" aria-label="Đi tới câu ${i + 1}">${i + 1}</button>`;
                }).join("")}
            </div>
			${reviewMode ? "" : `<div class="question-render-submit"><button type="button" class="btn btn-success" data-practice-grade>Chấm điểm bài làm</button></div>`}

        </div>`;
	
	
	drawMatchingLines(root);
	typesetQuestionMath(root);
}

	function selectMatchingA(id) {
		const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
		if (!question) return;
		const answer = getPracticeAnswer(question);
		answer.pairs = answer.pairs || {};
		if (String(answer.selectedA ?? "") === String(id)) {
			answer.selectedA = "";
		} else {
			answer.selectedA = String(id);
		}
		renderPracticeQuestion();
		persistPracticeSnapshot();
	}


	function selectMatchingB(id) {
		const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
		if (!question) return;
		const answer = getPracticeAnswer(question);
		answer.pairs = answer.pairs || {};
		const selectedA = String(answer.selectedA ?? "");
		if (!selectedA) return;

		// Nếu đáp án B đã được ghép với A khác, gỡ cặp cũ để đáp án này chuyển sang A đang chọn.
		const interaction = getQuestionInteraction(question);
		const matchingMode = interaction.matching_mode || "one_to_one";

		// Chỉ one_to_one mới chuyển B khỏi A cũ.
		// many_to_one giữ nguyên các cặp khác cùng trỏ tới B.
		if (matchingMode === "one_to_one") {
			Object.keys(answer.pairs).forEach(aId => {
				if (String(answer.pairs[aId]) === String(id) && String(aId) !== selectedA) {
					delete answer.pairs[aId];
				}
			});
		}

		answer.pairs[selectedA] = String(id);
		answer.selectedA = "";
		renderPracticeQuestion();
		persistPracticeSnapshot();
	}


	function drawMatchingLines(root) {
		const board = root.querySelector("[data-matching-board]");
		if (!board) return;
		const svg = board.querySelector(".matching-lines");
		if (!svg) return;
		const rect = board.getBoundingClientRect();
		svg.setAttribute("viewBox", `0 0 ${rect.width} ${rect.height}`);
		svg.setAttribute("width", rect.width);
		svg.setAttribute("height", rect.height);
		svg.innerHTML = "";

		const question =     (state.practiceQuestions || [])[state.practiceQuestionIndex];
		if (!question) return;
		const answer = getPracticeAnswer(question);
		const pairs = answer.pairs || {};
		const leftItems = board.querySelectorAll("[data-matching-a]");
		const rightItems = board.querySelectorAll("[data-matching-b]");
		const rightById = new Map(Array.from(rightItems).map(el => [String(el.dataset.matchingB), el]));

		Object.entries(pairs).forEach(([aId, bId], index) => {
			const a = board.querySelector(`[data-matching-a="${CSS.escape(String(aId))}"]`);
			const b = rightById.get(String(bId));
			if (!a || !b) return;
			const ar = a.getBoundingClientRect();
			const br = b.getBoundingClientRect();
			const x1 = ar.right - rect.left;
			const y1 = ar.top + ar.height / 2 - rect.top;
			const x2 = br.left - rect.left;
			const y2 = br.top + br.height / 2 - rect.top;
			const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
			const bend = (x1 + x2) / 2;
			path.setAttribute("d", `M ${x1} ${y1} C ${bend} ${y1}, ${bend} ${y2}, ${x2} ${y2}`);
			path.setAttribute("class", `matching-connection matching-connection-${index % 6}`);
			svg.appendChild(path);
		});
	}



function savePracticeInput(target) {
    const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
    if (!question) return;
    const answer = getPracticeAnswer(question);
    const kind = target.dataset.questionAnswer;

    if (kind === "option") {
        const interaction = getQuestionInteraction(question);
        if (interaction.type === "single_choice") answer.selected = [target.dataset.optionId];
        else {
            const selected = new Set(answer.selected || []);
            target.checked ? selected.add(target.dataset.optionId) : selected.delete(target.dataset.optionId);
            answer.selected = Array.from(selected);
        }
    } else if (kind === "tf") {
        answer.values = answer.values || {};
        answer.values[target.dataset.statementId] = target.value === "true";
    } else if (kind === "number") {
        answer.value = target.value;
    } else if (kind === "fill-text") {
        answer.text = target.value;
    } else if (kind === "blank") {
        answer.values = answer.values || {};
        answer.values[target.dataset.blankId] = target.value;
    }
    renderPracticeQuestion();
	persistPracticeSnapshot();
}


function movePracticeOrder(direction, index) {
    const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
    if (!question) return;
    const answer = getPracticeAnswer(question);
    const interaction = getQuestionInteraction(question);
    const items = interaction.items || [];
    const order = answer.order || items.map(item => String(item.id));
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    answer.order = order;
    renderPracticeQuestion();
	persistPracticeSnapshot();
}



function showPracticeLoadingOverlay(title = "Đang chuẩn bị bài luyện tập", description = "Ứng dụng đang lấy ngân hàng câu hỏi từ Google Drive.") {
    hidePracticeLoadingOverlay();
    const overlay = document.createElement("div");
    overlay.id = "practice-loading-overlay";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    overlay.innerHTML = `
        <div class="practice-loading-card">
            <div class="practice-loading-spinner" aria-hidden="true"></div>
            <h3>${escapeHTML(title)}</h3>
            <p>${escapeHTML(description)}</p>
            <p>Vui lòng chờ trong giây lát, đừng đóng trang.</p>
        </div>`;
    const style = document.createElement("style");
    style.id = "practice-loading-overlay-style";
    style.textContent = `
        #practice-loading-overlay { position: fixed; inset: 0; z-index: 99999; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(15, 23, 42, .48); }
        #practice-loading-overlay .practice-loading-card { width: min(100%, 380px); padding: 28px 24px; text-align: center; background: #fff; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,.2); }
        #practice-loading-overlay h3 { margin: 16px 0 8px; color: #1e293b; }
        #practice-loading-overlay p { margin: 7px 0; color: #64748b; line-height: 1.5; }
        #practice-loading-overlay .practice-loading-spinner { width: 44px; height: 44px; margin: 0 auto; border: 4px solid #dbeafe; border-top-color: #2563eb; border-radius: 50%; animation: practice-loading-spin .8s linear infinite; }
        @keyframes practice-loading-spin { to { transform: rotate(360deg); } }
    `;
    document.head.appendChild(style);
    document.body.appendChild(overlay);
}


	function hidePracticeLoadingOverlay() {
		document.getElementById("practice-loading-overlay")?.remove();
		document.getElementById("practice-loading-overlay-style")?.remove();
	}



function getPracticeSections() {
    return state.studyController?.getSections?.() || [];
}


function openPracticeScope(mode) {
    const sections = getPracticeSections();
    const panel = document.getElementById("practice-scope-panel");
    const modeGrid = document.querySelector("#page-practice .mode-grid");
    const list = document.getElementById("practice-scope-list");
    const message = document.getElementById("mode-message");
    const keywordInput = document.getElementById("practice-keyword");

    if (!sections.length) {
        if (message) message.textContent = "Chủ đề chưa có danh sách nội dung để chọn.";
        return;
    }

    state.practicePendingMode = mode;
    state.practiceSelectedTopicIds = sections.map(section => String(section.id));
    if (keywordInput) keywordInput.value = "";

    if (modeGrid) modeGrid.hidden = true;
    if (panel) panel.hidden = false;
    if (message) message.textContent = "";

    const questionPool = state.currentTopicData?.questions || [];
    list.innerHTML = sections.map(section => {
        const id = String(section.id);
        const count = questionPool.filter(question =>
            String(question.topic_id ?? "").trim() === id
        ).length;
        const apiCount = Number(state.currentTopicData?.questionCounts?.[id] || 0);
        const displayCount = count || apiCount;
        return `
            <label class="practice-scope-item">
                <input type="checkbox" data-practice-topic-id="${escapeHTML(id)}" checked>
                <span class="practice-scope-item-text">
                    <strong>${escapeHTML(section.title || id)}</strong>
                    ${section.description ? `<small>${escapeHTML(section.description)}</small>` : ""}
                </span>
                <span class="practice-scope-count">${displayCount ? `${displayCount} câu` : "Chưa có câu"}</span>
            </label>`;
    }).join("");

    updatePracticeScopeSummary();
}



function updatePracticeScopeSummary() {
    const sections = getPracticeSections();
    const selected = new Set(state.practiceSelectedTopicIds || []);
    const keyword = String(document.getElementById("practice-keyword")?.value || "").trim();
    const summary = document.getElementById("practice-scope-summary");
    const questionPool = state.currentTopicData?.questions || [];

    document.querySelectorAll("[data-practice-topic-id]").forEach(input => {
        const id = String(input.dataset.practiceTopicId);
        const loadedCount = questionPool.filter(question =>
            String(question.topic_id ?? "").trim() === id
        ).length;
        const apiCount = Number(state.currentTopicData?.questionCounts?.[id] || 0);
        const count = loadedCount || apiCount;
        const label = input.closest(".practice-scope-item")?.querySelector(".practice-scope-count");
        if (label) label.textContent = count ? `${count} câu` : "Chưa có câu";
    });

    if (!summary) return;
    if (keyword) {
        summary.textContent = "Đang luyện theo từ khóa: " + keyword + " · AI sẽ tạo câu hỏi theo trọng tâm này.";
        return;
    }

    const selectedQuestions = questionPool.filter(question =>
        selected.has(String(question.topic_id ?? "").trim())
    );
    summary.textContent = `Đã chọn ${selected.size}/${sections.length} nội dung · ${selectedQuestions.length} câu hỏi khớp`;
}



function closePracticeScope() {
    const panel = document.getElementById("practice-scope-panel");
    const modeGrid = document.querySelector("#page-practice .mode-grid");
    if (panel) panel.hidden = true;
    if (modeGrid) modeGrid.hidden = false;
    state.practicePendingMode = null;
}

function resetPracticeSessionState({ clearQuestions = true } = {}) {
    state.practiceQuestionIndex = 0;
    state.practiceAnswers = {};
    state.practiceReviewMode = false;
    state.practiceGrading = null;
    state.practiceDisplayOrders = {};

    if (clearQuestions) state.practiceQuestions = [];

    const root = document.getElementById("question-render-root");
    if (root) {
        root.innerHTML = '<div class="empty-state">Khung hiển thị câu hỏi sẽ được khởi tạo tại đây.</div>';
    }
}


async function startPractice(mode) {
    // Trước khi tạo bài mới, kiểm tra xem còn phiên luyện tập chưa hoàn thành không.
    let activeSnapshot = null;
    try {
        activeSnapshot = await CacheManager.get(PRACTICE_SESSION_CACHE_KEY);
    } catch (error) {
        console.warn("Không thể kiểm tra phiên luyện tập đang lưu:", error);
    }

    if (
        activeSnapshot?.status === "in_progress" &&
        activeSnapshot?.schemaVersion === 1 &&
        Array.isArray(activeSnapshot.questions) &&
        activeSnapshot.questions.length > 0
    ) {
        const shouldContinue = window.confirm(
            "Bạn đang có một phiên luyện tập chưa hoàn thành.\n\n" +
            "Chọn OK để TIẾP TỤC phiên cũ.\n" +
            "Chọn Hủy để CHẤM ĐIỂM và kết thúc phiên cũ, sau đó tạo bài mới."
        );

        if (shouldContinue) {
            // Khôi phục nguyên trạng phiên cũ; không tạo bộ câu hỏi mới.
            applyPracticeSnapshot(activeSnapshot, { broadcast: false });
            return;
        }

        // Lưu tạm trạng thái màn hình/bài mới mà học sinh đang chọn.
        const previousPage = Object.keys(pages).find(name =>
            pages[name]?.classList.contains("active")
        ) || "practice";
        const previousState = {
            practiceSessionId: state.practiceSessionId,
            practiceSnapshotUpdatedAt: state.practiceSnapshotUpdatedAt,
            practiceStartedAt: state.practiceStartedAt,
            currentSubject: state.currentSubject,
            currentTopic: state.currentTopic,
            practiceMode: state.practiceMode,
            practiceQuestionCount: state.practiceQuestionCount,
            practiceQuestions: state.practiceQuestions,
            practiceQuestionIndex: state.practiceQuestionIndex,
            practiceAnswers: state.practiceAnswers,
            practiceDisplayOrders: state.practiceDisplayOrders,
            practiceSelectedTopicIds: state.practiceSelectedTopicIds,
            practiceReviewMode: state.practiceReviewMode,
            practiceGrading: state.practiceGrading
        };

        const previousTitle = document.getElementById("question-render-title")?.textContent || "";
        const previousSubtitle = document.getElementById("question-render-subtitle")?.textContent || "";

        // Tạm nạp snapshot cũ vào state để bộ chấm điểm và hàm lưu lịch sử
        // sử dụng đúng môn, chủ đề, câu hỏi và câu trả lời của phiên cũ.
        const restored = applyPracticeSnapshot(activeSnapshot, { broadcast: false });
        if (!restored) {
            Object.assign(state, previousState);
            navigate(previousPage);
            return;
        }

        const oldGrading = gradePractice();
        state.practiceGrading = oldGrading;
        renderPracticeResults(oldGrading);
        await savePracticeSession(oldGrading);

        // Phiên cũ đã được chấm; xóa snapshot trước khi bắt đầu tạo phiên mới.
        try {
            await CacheManager.remove(PRACTICE_SESSION_CACHE_KEY);
        } catch (error) {
            console.error("Không thể xóa snapshot phiên cũ:", error);
            showStatus("Không thể kết thúc phiên cũ vì chưa xóa được dữ liệu phiên. Vui lòng thử lại.", true);
            Object.assign(state, previousState);
            navigate(previousPage);
            return;
        }

        // Trả lại lựa chọn môn/chủ đề và phạm vi bài mới mà học sinh đang thiết lập.
        Object.assign(state, previousState);
        state.practiceSessionId = null;
        state.practiceSnapshotUpdatedAt = 0;
        state.practiceStartedAt = 0;
        resetPracticeSessionState();

        const title = document.getElementById("question-render-title");
        const subtitle = document.getElementById("question-render-subtitle");
        if (title) title.textContent = previousTitle;
        if (subtitle) subtitle.textContent = previousSubtitle;
        navigate(previousPage);
    }
	
	const sections = getPracticeSections();
    const selectedIds = new Set(state.practiceSelectedTopicIds || []);
    const message = document.getElementById("mode-message");
    const countSelect = document.getElementById("practice-question-count");
    const keyword = String(document.getElementById("practice-keyword")?.value || "").trim();
    const allowExternalKnowledge = document.getElementById("practice-allow-external-knowledge")?.checked === true;

	const requestedCount = Number(countSelect?.value || state.practiceQuestionCount || 10);
    const label = mode === "practice"
        ? `Luyện tập ${requestedCount} câu`
        : `Thử thách ${requestedCount} câu`;

    if (!keyword && !selectedIds.size) {
        if (message) message.textContent = "Bạn cần nhập từ khóa hoặc chọn ít nhất một đề mục để luyện tập.";
        return;
    }

    if (state.questionLoadPromise && !keyword) {
        try { await state.questionLoadPromise; } catch (_) {}
    }

    const allQuestions = state.currentTopicData?.questions || [];
    const selectedAll = sections.length > 0 && sections.every(section =>
        selectedIds.has(String(section.id))
    );
    const filteredQuestions = keyword ? [] : allQuestions.filter(question => {
        const sectionId = String(question.topic_id ?? question.lesson_id ?? "").trim();
        if (!sectionId) return selectedAll;
        return selectedIds.has(sectionId);
    });

    // Có từ khóa: luôn tạo trọn bộ bằng AI. Không có từ khóa:
    // chỉ gọi AI khi ngân hàng chưa đủ số câu được yêu cầu.
    const useAI = Boolean(keyword) || filteredQuestions.length < requestedCount;
    let practiceQuestions = filteredQuestions;
    let aiStats = null;

    if (useAI) {
        const topicId = state.currentTopic?.topic_id || state.currentTopic?.lesson_id;
        const topicName = String(state.currentTopic?.topic_name || state.currentTopic?.name || "").trim();
        if (!topicId) {
            if (message) message.textContent = "Không xác định được chủ đề để tạo câu hỏi AI.";
            return;
        }
        if (keyword && !topicName) {
            if (message) message.textContent = "Không xác định được tên bài học. Vui lòng tải lại bài học.";
            return;
        }

        const startedAt = Date.now();
        if (message) {
            message.textContent = keyword
                ? "AI đang tạo câu hỏi theo từ khóa bạn nhập..."
                : "Ngân hàng câu hỏi chưa đủ. AI đang tạo thêm câu hỏi...";
        }
        showPracticeLoadingOverlay(
            "AI đang tạo câu hỏi",
            keyword
                ? "Đang tập trung vào từ khóa và vận dụng kiến thức liên quan. Vui lòng chờ..."
                : "Đang tạo câu hỏi theo các đề mục đã chọn. Vui lòng chờ..."
        );

        try {
            const result = await generateAIPracticeQuestions(
                topicId,
                keyword ? [] : Array.from(selectedIds),
                requestedCount,
                { topicName, keyword, allowExternalKnowledge }
            );
            const generated = Array.isArray(result?.questions) ? result.questions : [];
            aiStats = {
                frontendElapsedMs: Date.now() - startedAt,
                backendElapsedMs: Number(result?.elapsed_ms || 0),
                generated: generated.length,
                requested: Number(result?.requested || requestedCount),
                invalid: Number(result?.invalid_count || 0)
            };
            practiceQuestions = generated;
            if (!generated.length) {
                if (message) message.textContent = "AI không tạo được câu hỏi hợp lệ. Vui lòng thử lại hoặc đổi từ khóa.";
                return;
            }
        } catch (error) {
            console.error("Tạo câu hỏi AI thất bại:", error);
            if (message) message.textContent = "Tạo câu hỏi AI thất bại: " + (error?.message || "Lỗi không xác định");
            return;
        } finally {
            hidePracticeLoadingOverlay();
        }
    }

    if (!practiceQuestions.length) {
        if (message) message.textContent = "Không có câu hỏi phù hợp với phạm vi đã chọn.";
        return;
    }

	resetPracticeSessionState({ clearQuestions: false });
    state.practiceSessionId = `practice-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    state.practiceStartedAt = Date.now();
    state.practiceSnapshotUpdatedAt = 0;
    state.practiceMode = mode;
    state.practiceQuestionCount = requestedCount;
    state.practiceQuestions = shufflePracticeItems(practiceQuestions).slice(0, requestedCount);
    state.practiceSelectedTopicIds = keyword ? [] : Array.from(selectedIds);
    state.practiceQuestionIndex = 0;
    state.practiceAnswers = {};



    const title = document.getElementById("question-render-title");
    const subtitle = document.getElementById("question-render-subtitle");
    const root = document.getElementById("question-render-root");
    if (title) title.textContent = `🎯 ${label.toUpperCase()}`;
    if (subtitle) {
        const selectedNames = sections
            .filter(section => selectedIds.has(String(section.id)))
            .map(section => section.title);
        const scopeLabel = keyword
            ? `Từ khóa: ${keyword}`
            : selectedNames.join(", ");
        const base = `${state.currentSubject?.subject_name || ""} · ${state.currentTopic?.topic_name || ""} · ${scopeLabel}`;
        subtitle.textContent = aiStats
            ? `${base} · AI: ${aiStats.generated}/${requestedCount} câu · ${(aiStats.frontendElapsedMs / 1000).toFixed(1)} giây`
            : base;
    }
    if (root) root.dataset.theme = state.currentSubject?.subject_id || "default";
    if (message) {
        message.textContent = aiStats && aiStats.generated < requestedCount
            ? `AI chỉ tạo được ${aiStats.generated}/${requestedCount} câu hợp lệ (có ${aiStats.invalid} câu bị loại).`
            : "";
    }
    renderPracticeQuestion();
    navigate("questionRender");
	await persistPracticeSnapshot();

}


document.addEventListener("click", async event => {
	if (event.target.closest("#open-multi-review")) {
        openMultiReviewPage();
        return;
    }
	
	if (event.target.closest("#open-description-exam")) {
		const descriptionInput = document.getElementById("exam-description");
		const message = document.getElementById("description-exam-message");
		if (descriptionInput) descriptionInput.value = "";
		if (message) {
			message.hidden = true;
			message.textContent = "";
		}
		const subtitle = document.getElementById("description-exam-subtitle");
		if (subtitle && state.currentSubject) {
			subtitle.textContent = `Môn ${state.currentSubject.subject_name} — mô tả đề bạn muốn tạo.`;
		}
		navigate("descriptionExam");
		return;
	}

    if (event.target.closest("#multi-review-clear")) {
        state.multiReviewSelected.clear();
        renderMultiReviewTopics(document.getElementById("multi-review-search")?.value || "");
        return;
    }

	if (event.target.closest("#multi-review-select-visible")) {
        const keyword = document.getElementById("multi-review-search")?.value || "";
        getVisibleMultiReviewTopics(keyword).forEach(topic => {
            state.multiReviewSelected.add(getLessonId(topic));

        });
        renderMultiReviewTopics(keyword);
        return;
    }

    if (event.target.closest("#multi-review-deselect-visible")) {
        const keyword = document.getElementById("multi-review-search")?.value || "";
        getVisibleMultiReviewTopics(keyword).forEach(topic => {
            state.multiReviewSelected.delete(getLessonId(topic));

        });
        renderMultiReviewTopics(keyword);
        return;
    }

    if (event.target.closest("#multi-review-continue")) {
        const message = document.getElementById("multi-review-message");
        if (message) message.textContent = `Đã chọn ${state.multiReviewSelected.size} bài. Bước kết nối AI sẽ được thực hiện sau.`;
        return;
    }


	const topicBack = event.target.closest("[data-topic-back]");
    if (topicBack) {
        state.topicPath = state.topicPath.slice(0, -1);
        const searchInput = document.getElementById("topic-search");
        if (searchInput) searchInput.value = "";
        renderTopics();
        return;
    }


    const topicPathButton = event.target.closest("[data-topic-path-index]");
    if (topicPathButton) {
        const index = Number(topicPathButton.dataset.topicPathIndex);
        state.topicPath = index < 0 ? [] : state.topicPath.slice(0, index + 1);
        const searchInput = document.getElementById("topic-search");
        if (searchInput) searchInput.value = "";
        renderTopics();
        return;
    }

    const goButton = event.target.closest("[data-go]");
    if (goButton) {
        const target = goButton.dataset.go;
        if (target === "topics" && !state.currentSubject) return;
        if (target === "lesson" && !state.currentTopicData) return;
		if (target === "practice" && pages.questionRender?.classList.contains("active")) {
            // Lưu trạng thái hiện tại rồi mới rời màn hình câu hỏi.
            await persistPracticeSnapshot();
        }

        navigate(target);
        return;
    }

    const subjectCard = event.target.closest("[data-subject-id]");
    if (subjectCard) {
        selectSubject(subjectCard.dataset.subjectId);
        return;
    }

	const multiReviewCheckbox = event.target.closest("[data-multi-review-topic]");
		if (multiReviewCheckbox) {
			const topicId = multiReviewCheckbox.dataset.multiReviewTopic;
			if (multiReviewCheckbox.checked) state.multiReviewSelected.add(topicId);
			else state.multiReviewSelected.delete(topicId);
			updateMultiReviewSelectionUI();
			return;
		}



    const topicButton = event.target.closest("[data-topic-id]");
    if (topicButton) {
        handleTopicSelection(
            topicButton.dataset.topicId,
            topicButton.dataset.topicSearchResult === "1"
        );
        return;
    }

    if (event.target.closest("[data-practice-scope-select-all]")) {
		const keywordInput = document.getElementById("practice-keyword");
		if (keywordInput) keywordInput.value = "";


        state.practiceSelectedTopicIds = getPracticeSections().map(section => String(section.id));
        document.querySelectorAll("[data-practice-topic-id]").forEach(input => input.checked = true);
        updatePracticeScopeSummary();
        return;
    }


    if (event.target.closest("[data-practice-scope-clear]")) {
		const keywordInput = document.getElementById("practice-keyword");
		if (keywordInput) keywordInput.value = "";

        state.practiceSelectedTopicIds = [];
        document.querySelectorAll("[data-practice-topic-id]").forEach(input => input.checked = false);
        updatePracticeScopeSummary();
        return;
    }


    if (event.target.closest("[data-practice-scope-back]")) {
        closePracticeScope();
        return;
    }


    const practiceStartButton = event.target.closest("[data-practice-scope-start]");
    if (practiceStartButton) {
        // Chặn click lặp trong lúc đang tải/tạo bộ câu hỏi.
        if (practiceStartButton.disabled) return;

        const originalText = practiceStartButton.textContent;
        practiceStartButton.disabled = true;
        practiceStartButton.textContent = "Đang chuẩn bị câu hỏi...";

        try {
            await startPractice(state.practicePendingMode || "practice");
        } catch (error) {
            console.error("Không thể bắt đầu luyện tập:", error);
            const message = document.getElementById("mode-message");
            if (message) {
                message.textContent = "Không thể bắt đầu luyện tập. Vui lòng thử lại.";
            }
        } finally {
            // Luôn mở lại nút, kể cả khi tải câu hỏi thất bại hoặc hàm return sớm.
            practiceStartButton.disabled = false;
            practiceStartButton.textContent = originalText;
        }

        return;
    }

	const modeButton = event.target.closest("[data-mode]");
    if (modeButton) openPracticeScope(modeButton.dataset.mode);

});

	document.getElementById("multi-review-search")?.addEventListener("input", event => {
		renderMultiReviewTopics(event.target.value);
	});


	document.getElementById("subject-list").addEventListener("keydown", event => {
		if ((event.key === "Enter" || event.key === " ") &&
			event.target.matches("[data-subject-id]")) {
			event.preventDefault();
			selectSubject(event.target.dataset.subjectId);
		}
	});

	document.getElementById("topic-search").addEventListener("input", event => {
		renderTopics(event.target.value);
	});

	const lessonNav = document.getElementById("lesson-nav");
	if (lessonNav) {
		lessonNav.addEventListener("click", () => {
			saveStudyProgress();
		});
}


window.addEventListener("scroll", () => {
    const currentPage = Object.keys(pages).find(name => pages[name]?.classList.contains("active"));
    if (currentPage === "lesson" || currentPage === "practice") {
        saveStudyProgress();
    }
}, { passive: true });


function isHomePage() {
    return pages.subjects?.classList.contains("active") === true;
}


function goHomeFromLogo() {
    // Nếu đang ở trang chọn môn: logo có chức năng RESET dữ liệu.
    if (isHomePage()) {
        const confirmed = window.confirm(
            "Bạn có muốn reset dữ liệu ứng dụng?\n\n" +
            "Cache bài học, danh sách môn/chủ đề và tiến trình học " +
            "trên thiết bị này sẽ bị xóa."
        );

        if (!confirmed) return;

        resetAppDataFromLogo();
        return;
    }

    // Nếu đang ở trang khác: chỉ về trang chọn môn, giữ cache và tiến trình.
    state.currentSubject = null;
    state.currentTopic = null;
    state.topicPath = [];
    state.currentTopicData = null;
    state.studyController = null;
	questionLoadPromise: null;
    questionLoadTopicId: null;



    // Không gọi clearStudyProgress() tại đây.
    navigate("subjects");
}

// ===== HISTORY PAGE NAVIGATION (TOP-LEVEL) =====
const openHistoryButton = document.getElementById("open-study-history");
if (openHistoryButton) {
    openHistoryButton.addEventListener("click", () => navigate("history"));
}


const historyBackButton = document.getElementById("history-back");
if (historyBackButton) {
    historyBackButton.addEventListener("click", () => {
        const target = pages[state.historyReturnPage] ? state.historyReturnPage : "subjects";
        navigate(target);
    });
}


const historyClearFiltersButton = document.getElementById("history-clear-filters");
if (historyClearFiltersButton) {
    historyClearFiltersButton.addEventListener("click", () => {
        const keyword = document.getElementById("history-keyword");
        const subject = document.getElementById("history-subject-filter");
        const topic = document.getElementById("history-topic-filter");
        const date = document.getElementById("history-date-filter");
        const mode = document.getElementById("history-mode-filter");
        const sort = document.getElementById("history-sort-filter");
        if (keyword) keyword.value = "";
        if (subject) subject.value = "";
        if (topic) {
            topic.value = "";
            topic.disabled = true;
        }
        if (date) date.value = "all";
        if (mode) mode.value = "";
        if (sort) sort.value = "newest";
		historyRenderResults();

    });
}

// ===== HISTORY DATA / FILTER / DASHBOARD =====
let historySessions = [];
let historyDataLoaded = false;
let historyLoadPromise = null;


function historyEscape(value) {
    return escapeHTML(value == null ? "" : String(value));
}


function historyFormatDate(timestamp) {
    const date = new Date(Number(timestamp) || 0);
    if (!Number.isFinite(date.getTime())) return "—";
    return date.toLocaleString("vi-VN", {
        day: "2-digit", month: "2-digit", year: "numeric",
        hour: "2-digit", minute: "2-digit"
    });
}


function historyModeLabel(mode) {
    const labels = {
        practice: "Luyện tập",
        review: "Ôn tập",
        exam: "Kiểm tra",
        multiReview: "Ôn nhiều chủ đề"
    };
    return labels[mode] || mode || "Luyện tập";
}


function historyGetFilters() {
    return {
        keyword: (document.getElementById("history-keyword")?.value || "").trim().toLowerCase(),
        subject: document.getElementById("history-subject-filter")?.value || "",
        topic: document.getElementById("history-topic-filter")?.value || "",
        date: document.getElementById("history-date-filter")?.value || "all",
        mode: document.getElementById("history-mode-filter")?.value || "",
        sort: document.getElementById("history-sort-filter")?.value || "newest"
    };
}


function historyFilteredSessions() {
    const filters = historyGetFilters();
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const weekStart = todayStart - 6 * 24 * 60 * 60 * 1000;
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    let rows = historySessions.filter(session => {
        const subjectId = String(session.subject_id || "");
        const topicId = String(session.topic_id || "");
        const timestamp = Number(session.created_at || 0);
        const subjectName = String(session.subject_name || "").toLowerCase();
        const topicName = String(session.topic_name || "").toLowerCase();
        const keywordMatch = !filters.keyword || subjectName.includes(filters.keyword) || topicName.includes(filters.keyword);
        const dateMatch = filters.date === "all" ||
            (filters.date === "today" && timestamp >= todayStart) ||
            (filters.date === "7days" && timestamp >= weekStart) ||
            (filters.date === "month" && timestamp >= monthStart);
        return keywordMatch && dateMatch &&
            (!filters.subject || subjectId === filters.subject) &&
            (!filters.topic || topicId === filters.topic) &&
            (!filters.mode || String(session.mode || "practice") === filters.mode);
    });

    if (filters.sort === "oldest") rows.sort((a, b) => Number(a.created_at || 0) - Number(b.created_at || 0));
    else if (filters.sort === "score-high") rows.sort((a, b) => Number(b.score_percent || 0) - Number(a.score_percent || 0));
    else if (filters.sort === "score-low") rows.sort((a, b) => Number(a.score_percent || 0) - Number(b.score_percent || 0));
    else rows.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    return rows;
}


function historyUpdateTopicOptions() {
    const topicSelect = document.getElementById("history-topic-filter");
    const subjectId = document.getElementById("history-subject-filter")?.value || "";
    if (!topicSelect) return;
    const previous = topicSelect.value;
    const relevant = historySessions.filter(session => !subjectId || String(session.subject_id) === subjectId);
    const topics = new Map();
    relevant.forEach(session => {
        const id = String(session.topic_id || "");
        if (id) topics.set(id, String(session.topic_name || id));
    });
    topicSelect.innerHTML = '<option value="">Tất cả chủ đề</option>' +
        [...topics.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"))
            .map(([id, name]) => `<option value="${historyEscape(id)}">${historyEscape(name)}</option>`).join("");
    topicSelect.disabled = topics.size === 0;
    if (topics.has(previous)) topicSelect.value = previous;
}


function historyRenderOverview() {
    const sessions = historySessions;
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const monthCount = sessions.filter(session => Number(session.created_at || 0) >= monthStart).length;
    const subjectMap = new Map();
    sessions.forEach(session => {
        const id = String(session.subject_id || "");
        if (id) subjectMap.set(id, session.subject_name || id);
    });
    const average = sessions.length
        ? sessions.reduce((sum, session) => sum + Number(session.score_percent || 0), 0) / sessions.length
        : null;
    const setText = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    };
    setText("history-total-sessions", sessions.length.toLocaleString("vi-VN"));
    setText("history-month-sessions", monthCount.toLocaleString("vi-VN"));
    setText("history-average-score", average == null ? "—" : `${average.toFixed(1)}%`);
    setText("history-subject-count", subjectMap.size.toLocaleString("vi-VN"));
    historyRenderRadar(sessions, subjectMap);
}


function historyRenderRadar(sessions, subjectMap) {
    const root = document.getElementById("history-radar-placeholder");
    if (!root) return;

    // Nguồn danh sách môn là state.subjects – cùng dữ liệu với page-subjects.
    // Không phụ thuộc môn đã xuất hiện trong lịch sử luyện tập.
    const databaseSubjects = Array.isArray(state.subjects) ? state.subjects : [];

    const subjects = databaseSubjects.map(subject => {
        const id = String(subject.subject_id || "");
        const name = String(subject.subject_name || id || "Môn học");
        const count = sessions.filter(session => String(session.subject_id || "") === id).length;
        return { id, name, count };
    }).filter(subject => subject.id);

    if (!subjects.length) {
        root.innerHTML = '<div class="history-placeholder-icon">🕸️</div><strong>Chưa tải được danh sách môn học</strong><p>Vui lòng quay lại trang chọn môn và thử tải lại dữ liệu.</p>';
        return;
    }


    // Giữ thứ tự môn như danh sách ở page-subjects; không cắt bớt môn.
    const shown = subjects;
    const max = Math.max(1, ...shown.map(item => item.count));
    const width = 460, height = 300, cx = 230, cy = 145, radius = 100;
    const angleFor = index => -Math.PI / 2 + index * 2 * Math.PI / shown.length;
    const point = (index, scale) => {
        const angle = angleFor(index);
        return [cx + Math.cos(angle) * radius * scale, cy + Math.sin(angle) * radius * scale];
    };
    const polygon = scale => shown.map((item, index) => point(index, scale)).map(p => p.join(",")).join(" ");

    let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Biểu đồ tần suất luyện tập theo tất cả môn học" style="width:100%;max-width:520px;height:auto">`;

    // Các vòng nền radar.
    for (let level = 1; level <= 4; level++) {
        const points = shown.map((item, index) => point(index, level / 4)).map(p => p.join(",")).join(" ");
        svg += `<polygon points="${points}" fill="none" stroke="#dbe3ee" stroke-width="1"/>`;
    }

    // Trục từ tâm tới từng môn.
    shown.forEach((item, index) => {
        const [x, y] = point(index, 1);
        svg += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#dbe3ee"/>`;
    });

    // Môn chưa luyện có count=0, vẫn xuất hiện nhãn và điểm dữ liệu tại tâm.
    const values = shown.map(item => item.count / max);
    const dataPoints = values.map((value, index) => point(index, value)).map(p => p.join(",")).join(" ");
    svg += `<polygon points="${dataPoints}" fill="rgba(37,99,235,.18)" stroke="#2563eb" stroke-width="2.5"/>`;

    shown.forEach((item, index) => {
        const [x, y] = point(index, values[index]);
        const [lx, ly] = point(index, 1.18);
        const anchor = lx < cx - 10 ? "end" : lx > cx + 10 ? "start" : "middle";
        const label = `${item.name} (${item.count})`;
        const maxChars = 15;
		const lines = [];
		const words = label.split(/\s+/);
		let currentLine = "";
		
		words.forEach(word => {
			const candidate = currentLine ? `${currentLine} ${word}` : word;
			if (currentLine && candidate.length > maxChars) {
			lines.push(currentLine);
			currentLine = word;
			} else {
			currentLine = candidate;
			}
		});
		if (currentLine) lines.push(currentLine);
        const lineHeight = 13;
        const firstDy = -((lines.length - 1) * lineHeight) / 2;
        const tspans = lines.map((line, lineIndex) =>
            `<tspan x="${lx}" dy="${lineIndex === 0 ? firstDy : lineHeight}">${historyEscape(line)}</tspan>`
        ).join("");
        svg += `<circle cx="${x}" cy="${y}" r="3.5" fill="#2563eb"/><text x="${lx}" y="${ly}" text-anchor="${anchor}" dominant-baseline="middle" font-size="11" fill="#334155">${tspans}</text>`;
    });



    svg += `</svg><p>Biểu đồ thể hiện số phiên luyện tập theo từng môn trong toàn bộ lịch sử. Môn chưa luyện tập vẫn hiển thị với số phiên 0.</p>`;
    root.innerHTML = svg;
}




function historyRenderResults() {
    const body = document.getElementById("history-results-body");
    const countLabel = document.getElementById("history-result-count");
    if (!body) return;
    const rows = historyFilteredSessions();
    if (countLabel) countLabel.textContent = `${rows.length.toLocaleString("vi-VN")} phiên`;
    if (!rows.length) {
        body.innerHTML = `<tr><td colspan="6"><div class="history-empty-state"><div>📭</div><strong>Không tìm thấy phiên luyện tập</strong><p>Thử thay đổi hoặc xóa bộ lọc.</p></div></td></tr>`;
        return;
    }
    body.innerHTML = rows.map(session => {
        const percent = Number(session.score_percent || 0);
        const scoreClass = percent >= 80 ? "history-score-high" : percent >= 50 ? "history-score-mid" : "history-score-low";
        const questionCount = Number(session.question_count || 0);
        return `<tr>
            <td><strong>${historyEscape(session.subject_name || "Môn học")}</strong><br><span class="history-topic-cell">${historyEscape(session.topic_name || "Chủ đề")}</span></td>
            <td>${historyFormatDate(session.created_at)}</td>
            <td>${historyEscape(historyModeLabel(session.mode))}</td>
            <td>${questionCount.toLocaleString("vi-VN")}</td>
            <td><span class="history-score-pill ${scoreClass}">${percent.toFixed(1)}%</span><br><small>${Number(session.earned || 0)}/${Number(session.total || 0)} điểm</small></td>
            <td><button type="button" class="btn btn-secondary btn-sm" data-history-session="${historyEscape(session.session_id)}">Xem</button></td>
        </tr>`;
    }).join("");
}


async function historyLoadData(force = false) {
    if (historyLoadPromise && !force) return historyLoadPromise;
    historyLoadPromise = (async () => {
        const body = document.getElementById("history-results-body");
        if (body && !historyDataLoaded) body.innerHTML = '<tr><td colspan="6"><div class="history-empty-state"><strong>Đang tải lịch sử...</strong></div></td></tr>';
        try {
            historySessions = await StatsManager.getAllSessions();
            historyDataLoaded = true;
            const subjectSelect = document.getElementById("history-subject-filter");
            if (subjectSelect) {
                const previous = subjectSelect.value;
                const subjectMap = new Map();
                historySessions.forEach(session => {
                    const id = String(session.subject_id || "");
                    if (id) subjectMap.set(id, String(session.subject_name || id));
                });
                subjectSelect.innerHTML = '<option value="">Tất cả môn học</option>' +
                    [...subjectMap.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"))
                        .map(([id, name]) => `<option value="${historyEscape(id)}">${historyEscape(name)}</option>`).join("");
                if (subjectMap.has(previous)) subjectSelect.value = previous;
            }
            const modeSelect = document.getElementById("history-mode-filter");
            if (modeSelect) {
                const previous = modeSelect.value;
                const modes = [...new Set(historySessions.map(session => String(session.mode || "practice")))];
                modeSelect.innerHTML = '<option value="">Tất cả chế độ</option>' + modes
                    .map(mode => `<option value="${historyEscape(mode)}">${historyEscape(historyModeLabel(mode))}</option>`).join("");
                if (modes.includes(previous)) modeSelect.value = previous;
            }
            historyUpdateTopicOptions();
            historyRenderOverview();
            historyRenderResults();
            const hint = document.querySelector(".history-filter-hint");
            //if (hint) hint.textContent = "Dữ liệu được đọc trực tiếp từ nhật ký IndexedDB trên thiết bị này.";
        } catch (error) {
            console.error("Không tải được lịch sử luyện tập:", error);
            if (body) body.innerHTML = `<tr><td colspan="6"><div class="history-empty-state"><strong>Không đọc được lịch sử</strong><p>${historyEscape(error.message || "Lỗi IndexedDB")}</p></div></td></tr>`;
        } finally {
            historyLoadPromise = null;
        }
    })();
    return historyLoadPromise;
}


function historyBindFilters() {
    ["history-keyword", "history-subject-filter", "history-topic-filter", "history-date-filter", "history-mode-filter", "history-sort-filter"].forEach(id => {
        const element = document.getElementById(id);
        if (!element || element.dataset.historyBound) return;
        element.dataset.historyBound = "1";
        element.addEventListener(id === "history-keyword" ? "input" : "change", () => {
            if (id === "history-subject-filter") historyUpdateTopicOptions();
            historyRenderResults();
        });
    });
}


// Load dữ liệu mỗi khi vào trang; dữ liệu được đọc lại để cập nhật phiên mới.
const originalNavigateForHistory = navigate;

// Chèn việc nạp dữ liệu vào handler nút Lịch sử, không sửa hàm điều hướng hiện có.
if (openHistoryButton) {
    openHistoryButton.addEventListener("click", () => {
        historyBindFilters();
        historyLoadData(true);
    });
}


async function resetAppDataFromLogo() {
	


    const homeLogo = document.getElementById("home-logo");
    if (homeLogo) homeLogo.setAttribute("aria-busy", "true");

    showStatus("Đang xóa cache và dữ liệu ứng dụng...", false);

    try {
        await CacheManager.resetAppData();

        // Xóa khóa tiến trình cũ, không thuộc namespace TU_ON_BAI_.
        clearStudyProgress();

        // Làm sạch trạng thái RAM trước khi khởi động lại.
        state.subjects = [];
        state.topicsBySubject = {};
        state.currentSubject = null;
        state.currentTopic = null;
        state.topicPath = [];
        state.currentTopicData = null;
        state.studyController = null;

        // Tải lại ứng dụng ở trạng thái sạch.
        window.location.reload();
    } catch (error) {
        console.error("Reset ứng dụng thất bại:", error);
        showStatus("Không thể reset dữ liệu ứng dụng. " + error.message, true);
        if (homeLogo) homeLogo.removeAttribute("aria-busy");
    }
}




const homeLogo = document.getElementById("home-logo");
if (homeLogo) {
    homeLogo.addEventListener("click", goHomeFromLogo);
    homeLogo.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            goHomeFromLogo();
        }
    });
}

async function init() {
	
	// Kiem tra CacheManager khong chan qua trinh khoi dong app.
    CacheManager.set("__cache_manager_smoke_test__", { ok: true }, 60000)
        .then(async () => {
            const testData = await CacheManager.get("__cache_manager_smoke_test__");
            await CacheManager.remove("__cache_manager_smoke_test__");

            if (testData?.ok === true) {
                console.info("CacheManager: IndexedDB ghi/doc/xoa thanh cong.");
            } else {
                console.warn("CacheManager: Kiem tra doc cache khong thanh cong.");
            }
        })
        .catch(error => {
            console.warn("CacheManager: Kiem tra IndexedDB that bai:", error);
        });


    navigate("subjects");

    renderLoading(
        document.getElementById("subject-list"),
        "Đang kết nối và tải danh mục môn học..."
    );

    try {
        // Ưu tiên danh sách môn học đã lưu trong IndexedDB.
		let cachedSubjects = null;
		try {
			cachedSubjects = await CacheManager.get("subjects");
		} catch (cacheError) {
			console.warn("Cache môn học: không đọc được cache, sẽ tải từ máy chủ.", cacheError);
		}

		if (Array.isArray(cachedSubjects)) {
			state.subjects = cachedSubjects;
			console.info("Cache môn học: sử dụng dữ liệu IndexedDB.");
		} else {
			state.subjects = await fetchSubjects();

			// Lưu cache nền; lỗi lưu cache không làm hỏng việc tải môn học.
			CacheManager.set("subjects", state.subjects)
				.catch(cacheError => {
					console.warn("Cache môn học: không lưu được dữ liệu.", cacheError);
				});
		}
		
        renderSubjects();
        hideStatus();
		const savedProgress = restoreStudyProgress();
		if (savedProgress?.subjectId) {
			const savedSubject = state.subjects.find(
				subject => subject.subject_id === savedProgress.subjectId
			);
			if (savedSubject) {
				await selectSubject(savedSubject.subject_id);

				const savedLessonPath = savedProgress.lessonPath || savedProgress.topicPath;
				if (Array.isArray(savedLessonPath) && savedLessonPath.length) {

					const topicMap = new Map(
						(state.topicsBySubject[savedSubject.subject_id] || [])
						.map(lesson => [getLessonId(lesson), lesson])

					);
					state.topicPath = savedLessonPath
						.map(id => topicMap.get(id))
						.filter(Boolean);
					renderTopics();
				}

				const savedLessonId = savedProgress.lessonId || savedProgress.topicId;
				if (savedLessonId) {
					await selectTopic(savedLessonId);
					if (savedProgress.sectionId && state.studyController) {
						state.studyController.selectSection(savedProgress.sectionId);
					}
					if (Number.isFinite(savedProgress.scrollY)) {
						window.scrollTo({ top: savedProgress.scrollY, behavior: "instant" });
					}
				} else {
					navigate("topics");
				}
			}
		}



    } catch (error) {
        renderLoadError(
            document.getElementById("subject-list"),
            "Không thể tải danh mục môn học. " + error.message,
            "subjects"
        );

        showStatus("Không thể tải danh mục môn học.", true);
    }

    // Khôi phục phiên luyện tập chưa hoàn thành sau khi khởi tạo giao diện.
    try {
        const savedPracticeSnapshot = await CacheManager.get(PRACTICE_SESSION_CACHE_KEY);
        if (savedPracticeSnapshot) {
            const restored = applyPracticeSnapshot(savedPracticeSnapshot, { broadcast: false });
            if (restored) {
                console.info("Đã khôi phục phiên luyện tập đang làm.");
            } else {
                console.warn("Snapshot luyện tập không hợp lệ; bỏ qua khôi phục.");
            }
        }
    } catch (restoreError) {
        console.warn("Không thể khôi phục phiên luyện tập:", restoreError);
    }
}


init();


// Điều khiển render câu hỏi: nhập câu trả lời, chuyển câu và sắp xếp.
document.addEventListener("change", event => {
	const countSelect = event.target.closest("#practice-question-count");
    if (countSelect) {
        state.practiceQuestionCount = Number(countSelect.value) || 10;
        return;
    }


    const scopeInput = event.target.closest("[data-practice-topic-id]");
	if (scopeInput) {
		const keywordInput = document.getElementById("practice-keyword");
		if (keywordInput) keywordInput.value = "";

		const selected = new Set(state.practiceSelectedTopicIds || []);
		const id = String(scopeInput.dataset.practiceTopicId);
		if (scopeInput.checked) selected.add(id);
		else selected.delete(id);
		state.practiceSelectedTopicIds = Array.from(selected);
		updatePracticeScopeSummary();
		return;
	}

	const target = event.target.closest("[data-question-answer]");
    if (target) savePracticeInput(target);
});

document.addEventListener("click", event => {
    const root = event.target.closest("#question-render-root");
    if (!root) return;
	
	const gradeButton = event.target.closest("[data-practice-grade]");
    if (gradeButton) {
        state.practiceReviewMode = false;
        const grading = gradePractice();
        state.practiceGrading = grading;
        renderPracticeResults(grading);
        savePracticeSession(grading);

        // Chấm điểm là kết thúc phiên đang làm; không khôi phục phiên này như bài chưa hoàn thành.
        state.practiceSessionId = null;
        CacheManager.remove(PRACTICE_SESSION_CACHE_KEY).catch(error => {
            console.warn("Không thể xóa snapshot sau khi chấm điểm:", error);
        });
        return;
    }


    const reviewButton = event.target.closest("[data-grading-review]");
    if (reviewButton) {
        state.practiceReviewMode = true;
        renderPracticeQuestion();
        return;
    }

	const gradingBackButton = event.target.closest("[data-grading-back]");
    if (gradingBackButton) {
        state.practiceReviewMode = false;
        renderPracticeResults(state.practiceGrading);
        return;
    }


    const retryButton = event.target.closest("[data-grading-retry]");
    if (retryButton) {
        state.practiceQuestionIndex = 0;
        state.practiceAnswers = {};
        state.practiceReviewMode = false;
        state.practiceGrading = null;
        state.practiceSessionId = `practice-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        state.practiceStartedAt = Date.now();
        state.practiceSnapshotUpdatedAt = 0;

        renderPracticeQuestion();
        persistPracticeSnapshot();
        return;
    }





	const matchingA = event.target.closest("[data-matching-a]");
    if (matchingA) {
        selectMatchingA(matchingA.dataset.matchingA);
        return;
    }
    const matchingB = event.target.closest("[data-matching-b]");
    if (matchingB) {
        selectMatchingB(matchingB.dataset.matchingB);
        return;
    }



    const prev = event.target.closest("[data-question-prev]");
    if (prev && state.practiceQuestionIndex > 0) {
        state.practiceQuestionIndex--;
        renderPracticeQuestion();
		persistPracticeSnapshot();
        return;
    }

    const next = event.target.closest("[data-question-next]");
    const questions = state.practiceQuestions || [];

    if (next && state.practiceQuestionIndex < questions.length - 1) {
        state.practiceQuestionIndex++;
        renderPracticeQuestion();
		persistPracticeSnapshot();
        return;
    }

	const matchLeft = event.target.closest("[data-match-left-id]");
    if (matchLeft) {
        const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
        if (!question) return;
        const answer = getPracticeAnswer(question);
        answer.selectedLeft = matchLeft.dataset.matchLeftId;
        renderPracticeQuestion();
		persistPracticeSnapshot();
        return;
    }

	const matchRight = event.target.closest("[data-match-right-id]");
    if (matchRight) {
        const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
        if (!question) return;
        const answer = getPracticeAnswer(question);
        const leftId = String(answer.selectedLeft || "");
        if (!leftId) return;
        answer.pairs = answer.pairs || {};
        // Nếu đáp án phải đã được ghép với một mục trái khác, không cho dùng trùng.
        const rightId = String(matchRight.dataset.matchRightId);
        const alreadyUsedByOtherLeft = Object.entries(answer.pairs).some(([key, value]) =>
            key !== leftId && String(value) === rightId
        );
        if (alreadyUsedByOtherLeft) return;
        answer.pairs[leftId] = rightId;
        answer.selectedLeft = "";
        renderPracticeQuestion();
		persistPracticeSnapshot();
        return;
    }


    const nav = event.target.closest("[data-question-index]");
    if (nav) {
        state.practiceQuestionIndex = Number(nav.dataset.questionIndex) || 0;
        renderPracticeQuestion();
		persistPracticeSnapshot();
        return;
    }

    const move = event.target.closest("[data-order-move]");
    if (move) {
        movePracticeOrder(move.dataset.orderMove, Number(move.dataset.orderIndex));
    }
});

// Ordering drag-drop fill: Pointer Events cho chuột, cảm ứng và bút
const orderingPointerDrag = {
    pointerId: null,
    itemId: null,
    sourceElement: null,
    startX: 0,
    startY: 0,
    dragging: false,
    currentSlot: null
};

function clearOrderingPointerDrag() {
    if (orderingPointerDrag.sourceElement) {
        orderingPointerDrag.sourceElement.classList.remove("is-dragging");
    }
    if (orderingPointerDrag.currentSlot) {
        orderingPointerDrag.currentSlot.classList.remove("is-drop-target");
    }

    orderingPointerDrag.pointerId = null;
    orderingPointerDrag.itemId = null;
    orderingPointerDrag.sourceElement = null;
    orderingPointerDrag.startX = 0;
    orderingPointerDrag.startY = 0;
    orderingPointerDrag.dragging = false;
    orderingPointerDrag.currentSlot = null;
}

function getOrderingDropSlotAt(x, y) {
    const element = document.elementFromPoint(x, y);
    return element ? element.closest("[data-order-slot]") : null;
}

document.addEventListener("pointerdown", event => {
    if (event.button !== undefined && event.button !== 0) return;

    const item = event.target.closest("[data-order-drag-item]");
    if (!item || item.disabled) return;

    const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
    if (!question) return;
    const interaction = getQuestionInteraction(question);
    if (interaction.type !== "ordering" || interaction.mode !== "drag_drop_fill") return;

    clearOrderingPointerDrag();

    orderingPointerDrag.pointerId = event.pointerId;
    orderingPointerDrag.itemId = item.dataset.orderDragItem;
    orderingPointerDrag.sourceElement = item;
    orderingPointerDrag.startX = event.clientX;
    orderingPointerDrag.startY = event.clientY;

    // Giữ chuỗi sự kiện pointer tiếp tục chạy khi ngón tay/chuột rời khỏi nút.
    try {
        item.setPointerCapture(event.pointerId);
    } catch (error) {
        // Một số trình duyệt có thể không cho capture trong tình huống đặc biệt.
    }

    event.preventDefault();
});

document.addEventListener("pointermove", event => {
    if (orderingPointerDrag.pointerId !== event.pointerId) return;

    const deltaX = event.clientX - orderingPointerDrag.startX;
    const deltaY = event.clientY - orderingPointerDrag.startY;

    // Chỉ bắt đầu kéo sau khi di chuyển đủ xa, tránh nhận nhầm thao tác chạm nhẹ.
    if (!orderingPointerDrag.dragging && Math.hypot(deltaX, deltaY) >= 6) {
        orderingPointerDrag.dragging = true;
        orderingPointerDrag.sourceElement?.classList.add("is-dragging");
    }

    if (!orderingPointerDrag.dragging) return;
    event.preventDefault();

    const slot = getOrderingDropSlotAt(event.clientX, event.clientY);
    if (slot !== orderingPointerDrag.currentSlot) {
        orderingPointerDrag.currentSlot?.classList.remove("is-drop-target");
        orderingPointerDrag.currentSlot = slot;
        orderingPointerDrag.currentSlot?.classList.add("is-drop-target");
    }
});

document.addEventListener("pointerup", event => {
    if (orderingPointerDrag.pointerId !== event.pointerId) return;

    const wasDragging = orderingPointerDrag.dragging;
    const itemId = orderingPointerDrag.itemId;
    const slot = wasDragging ? getOrderingDropSlotAt(event.clientX, event.clientY) : null;

    // Lưu ID trước khi dọn trạng thái kéo.
    if (wasDragging && slot && itemId) {
        const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
        if (question) {
            const interaction = getQuestionInteraction(question);
            if (interaction.type === "ordering" && interaction.mode === "drag_drop_fill") {
                const answer = getPracticeAnswer(question);
                answer.slots = answer.slots || {};

                Object.keys(answer.slots).forEach(key => {
                    if (String(answer.slots[key]) === String(itemId)) delete answer.slots[key];
                });

                answer.slots[slot.dataset.orderSlot] = String(itemId);
            }
        }
    }

    clearOrderingPointerDrag();
    if (wasDragging && slot) {
		renderPracticeQuestion();
		persistPracticeSnapshot();
	}
});

document.addEventListener("pointercancel", event => {
    if (orderingPointerDrag.pointerId === event.pointerId) {
        clearOrderingPointerDrag();
    }
});

// Bỏ đáp án khỏi ô hoặc làm lại toàn bộ câu.

document.addEventListener("click", event => {
    const remove = event.target.closest("[data-order-slot-remove]");
    const reset = event.target.closest("[data-order-fill-reset]");
    if (!remove && !reset) return;

    const question = (state.practiceQuestions || [])[state.practiceQuestionIndex];
    if (!question) return;

    const interaction = getQuestionInteraction(question);
    if (interaction.type !== "ordering" || interaction.mode !== "drag_drop_fill") return;

    const answer = getPracticeAnswer(question);
    if (reset) {
        answer.slots = {};
    } else {
        answer.slots = answer.slots || {};
        delete answer.slots[remove.dataset.orderSlotRemove];
    }

    renderPracticeQuestion();
	persistPracticeSnapshot();
});

document.addEventListener("input", event => {
    const keywordInput = event.target.closest("#practice-keyword");
    if (!keywordInput) return;

    const keyword = String(keywordInput.value || "").trim();
    if (keyword) {
        state.practiceSelectedTopicIds = [];
        document.querySelectorAll("[data-practice-topic-id]").forEach(input => {
            input.checked = false;
        });
    }
    updatePracticeScopeSummary();
});

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.practiceSessionId) {
        persistPracticeSnapshot();
    }
});

window.addEventListener("pagehide", () => {
    if (state.practiceSessionId) persistPracticeSnapshot();
});

