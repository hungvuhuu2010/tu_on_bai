/*
 * stats-manager.js
 * Luu lich su va thong ke ca nhan hoa bang IndexedDB, khong dung TTL.
 * Du lieu doc lap voi cache bai hoc.
 */

const STATS_DB_NAME = "TU_ON_BAI_PERSONAL_STATS";
const STATS_DB_VERSION = 2;
const STATS_STORE = "practice_sessions";

function openStatsDB() {
    return new Promise((resolve, reject) => {
        if (!("indexedDB" in window)) {
            reject(new Error("Trinh duyet khong ho tro IndexedDB."));
            return;
        }

        const request = indexedDB.open(STATS_DB_NAME, STATS_DB_VERSION);

        request.onupgradeneeded = () => {
			const db = request.result;
			let store;

			if (!db.objectStoreNames.contains(STATS_STORE)) {
				store = db.createObjectStore(STATS_STORE, { keyPath: "session_id" });
				store.createIndex("created_at", "created_at", { unique: false });
				store.createIndex("subject_id", "subject_id", { unique: false });
				store.createIndex("topic_id", "topic_id", { unique: false });
				store.createIndex("owner_id", "owner_id", { unique: false });
			} else {
				store = request.transaction.objectStore(STATS_STORE);
				if (!store.indexNames.contains("owner_id")) {
					store.createIndex("owner_id", "owner_id", { unique: false });
				}
			}
		};


        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Khong mo duoc Stats DB."));
    });
}

function runStatsTransaction(mode, callback) {
    return openStatsDB().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction(STATS_STORE, mode);
        const store = tx.objectStore(STATS_STORE);
        let result;

        try {
            result = callback(store);
        } catch (error) {
            db.close();
            reject(error);
            return;
        }

        tx.oncomplete = () => {
            db.close();
            resolve(result);
        };
        tx.onerror = () => {
            db.close();
            reject(tx.error || new Error("Stats transaction loi."));
        };
        tx.onabort = () => {
            db.close();
            reject(tx.error || new Error("Stats transaction bi huy."));
        };
    }));
}

function makeSessionId() {
    return `S_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeQuestionResult(row) {
    return {
        question_id: String(row.question_id ?? row.questionId ?? ""),
        question_type: String(row.question_type ?? row.type ?? "unknown"),
        knowledge_id: row.knowledge_id ? String(row.knowledge_id) : null,
        earned: Number(row.earned || 0),
        total: Number(row.total || 0),
        correct: Number(row.correct ?? (Number(row.total) > 0 && Number(row.earned) === Number(row.total))),
        difficulty: row.difficulty ? String(row.difficulty) : null
    };
}

export const StatsManager = {
    async recordSession(session) {
        if (!session || !session.subject_id || !session.topic_id) {
            throw new Error("Phien luyen tap thieu subject_id/topic_id.");
        }

        const normalized = {
            session_id: String(session.session_id || makeSessionId()),
			owner_id: String(session.owner_id || "local"),

            created_at: Number(session.created_at || Date.now()),
            subject_id: String(session.subject_id),
            topic_id: String(session.topic_id),
            subject_name: session.subject_name ? String(session.subject_name) : "",
            topic_name: session.topic_name ? String(session.topic_name) : "",
            mode: String(session.mode || "practice"),
            score_percent: Number(session.score_percent || 0),
            earned: Number(session.earned || 0),
            total: Number(session.total || 0),
            question_count: Number(session.question_count || 0),
            graded_count: Number(session.graded_count || 0),
            questions: Array.isArray(session.questions)
                ? session.questions.map(normalizeQuestionResult)
                : []
        };

        await runStatsTransaction("readwrite", store => store.put(normalized));
        return normalized;
    },

    async getAllSessions() {
        return runStatsTransaction("readonly", store => new Promise((resolve, reject) => {
            const request = store.getAll();
            request.onsuccess = () => {
                const rows = Array.isArray(request.result) ? request.result : [];
                rows.sort((a, b) => Number(b.created_at) - Number(a.created_at));
                resolve(rows);
            };
            request.onerror = () => reject(request.error);
        }));
    },

    async getSummary(filters = {}) {
        const sessions = await this.getAllSessions();
        const filtered = sessions.filter(session =>
            (!filters.subject_id || session.subject_id === String(filters.subject_id)) &&
            (!filters.topic_id || session.topic_id === String(filters.topic_id))
        );

        const totalEarned = filtered.reduce((sum, session) => sum + Number(session.earned || 0), 0);
        const totalPossible = filtered.reduce((sum, session) => sum + Number(session.total || 0), 0);
        const questionCount = filtered.reduce((sum, session) => sum + Number(session.question_count || 0), 0);
        const gradedCount = filtered.reduce((sum, session) => sum + Number(session.graded_count || 0), 0);

        const byType = {};
        const byKnowledge = {};

        filtered.forEach(session => {
            (session.questions || []).forEach(question => {
                if (!question.total) return;

                const type = question.question_type || "unknown";
                if (!byType[type]) byType[type] = { earned: 0, total: 0, attempts: 0 };
                byType[type].earned += Number(question.earned || 0);
                byType[type].total += Number(question.total || 0);
                byType[type].attempts++;

                // knowledge_id chua duoc gan cho cau hoi trong schema hien tai.
                const knowledgeId = question.knowledge_id || "__UNASSIGNED__";
                const key = `${session.subject_id}::${session.topic_id}::${knowledgeId}::${type}`;
                if (!byKnowledge[key]) {
                    byKnowledge[key] = {
                        subject_id: session.subject_id,
                        topic_id: session.topic_id,
                        knowledge_id: question.knowledge_id || null,
                        question_type: type,
                        earned: 0,
                        total: 0,
                        attempts: 0
                    };
                }
                byKnowledge[key].earned += Number(question.earned || 0);
                byKnowledge[key].total += Number(question.total || 0);
                byKnowledge[key].attempts++;
            });
        });

        Object.values(byType).forEach(item => {
            item.percent = item.total ? Math.round(item.earned / item.total * 10000) / 100 : 0;
        });
        Object.values(byKnowledge).forEach(item => {
            item.percent = item.total ? Math.round(item.earned / item.total * 10000) / 100 : 0;
        });

        return {
            session_count: filtered.length,
            question_count: questionCount,
            graded_count: gradedCount,
            earned: totalEarned,
            total: totalPossible,
            percent: totalPossible ? Math.round(totalEarned / totalPossible * 10000) / 100 : 0,
            by_type: byType,
            by_knowledge: byKnowledge,
            recent_sessions: filtered.slice(0, 20)
        };
    },

    async clearAll() {
        return runStatsTransaction("readwrite", store => store.clear());
    },

    async exportData() {
        return {
            schema_version: 1,
            exported_at: Date.now(),
            sessions: await this.getAllSessions()
        };
    },

    async importData(payload, options = {}) {
        if (!payload || !Array.isArray(payload.sessions)) {
            throw new Error("File sao luu khong dung dinh dang.");
        }

        const sessions = payload.sessions.filter(row =>
            row && row.session_id && row.subject_id && row.topic_id
        );
        if (options.replace === true) await this.clearAll();

        await runStatsTransaction("readwrite", store => {
            sessions.forEach(session => store.put(session));
        });
        return sessions.length;
    }
};
