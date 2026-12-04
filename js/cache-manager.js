/* cache-manager.js
 * Cache bài học dùng IndexedDB; tiến trình học dùng localStorage riêng.
 * Chỉ quản lý dữ liệu thuộc webapp qua namespace TU_ON_BAI.
 */


const CACHE_DB_NAME = "TU_ON_BAI_CACHE";
const CACHE_DB_VERSION = 1;
const CACHE_VERSION = "1";
const APP_STORAGE_PREFIX = "TU_ON_BAI_";
const PROGRESS_STORAGE_KEY = APP_STORAGE_PREFIX + "STUDY_PROGRESS";


function openCacheDB() {
    return new Promise((resolve, reject) => {
        if (!("indexedDB" in window)) {
            reject(new Error("Trình duyệt không hỗ trợ IndexedDB."));
            return;
        }

        const request = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains("entries")) {
                db.createObjectStore("entries", { keyPath: "key" });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Không mở được Cache DB."));
    });
}


function cacheTransaction(mode, callback) {
    return openCacheDB().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction("entries", mode);
        const store = tx.objectStore("entries");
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
            reject(tx.error || new Error("Cache transaction lỗi."));
        };
        tx.onabort = () => {
            db.close();
            reject(tx.error || new Error("Cache transaction bị hủy."));
        };
    }));
}


export const CacheManager = {
    version: CACHE_VERSION,

    async get(key) {
        const cacheKey = String(key || "").trim();
        if (!cacheKey) return null;

        const entry = await cacheTransaction("readonly", store => {
            return new Promise((resolve, reject) => {
                const request = store.get(cacheKey);
                request.onsuccess = () => resolve(request.result || null);
                request.onerror = () => reject(request.error);
            });
        });

        if (!entry) return null;
        if (entry.version !== CACHE_VERSION ||
            (entry.expiresAt && Date.now() > entry.expiresAt)) {
            await this.remove(cacheKey);
            return null;
        }

        return entry.data;
    },


    async set(key, data, ttlMs = 7 * 24 * 60 * 60 * 1000) {
        const cacheKey = String(key || "").trim();
        if (!cacheKey) return false;

        const entry = {
            key: cacheKey,
            version: CACHE_VERSION,
            savedAt: Date.now(),
            expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0,
            data
        };

        await cacheTransaction("readwrite", store => store.put(entry));
        return true;
    },


    async remove(key) {
        const cacheKey = String(key || "").trim();
        if (!cacheKey) return;
        await cacheTransaction("readwrite", store => store.delete(cacheKey));
    },


    async clearCache() {
        await cacheTransaction("readwrite", store => store.clear());
    },


    saveProgress(progress) {
        try {
            localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify({
                version: CACHE_VERSION,
                savedAt: Date.now(),
                data: progress
            }));
            return true;
        } catch (error) {
            console.warn("Không lưu được tiến trình học:", error);
            return false;
        }
    },


    loadProgress() {
        try {
            const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
            if (!raw) return null;
            const saved = JSON.parse(raw);
            if (!saved || saved.version !== CACHE_VERSION) return null;
            return saved.data ?? null;
        } catch (error) {
            console.warn("Không đọc được tiến trình học:", error);
            return null;
        }
    },


    clearProgress() {
        localStorage.removeItem(PROGRESS_STORAGE_KEY);
    },


    clearAppLocalStorage() {
        // Chỉ xóa các khóa thuộc webapp, không đụng dữ liệu website khác.
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith(APP_STORAGE_PREFIX)) {
                keysToRemove.push(key);
            }
        }
        keysToRemove.forEach(key => localStorage.removeItem(key));
    },


    async resetAppData() {
        // Xóa cache IndexedDB và các khóa localStorage thuộc webapp.
        await this.clearCache();
        this.clearAppLocalStorage();
    }
};


/* Quy ước key sẽ dùng khi tích hợp ở bước sau:
 * subjects                 -> danh sách môn
 * topics:<subjectId>       -> cây chủ đề của một môn
 * lesson:<topicId>         -> toàn bộ dữ liệu bài học
 *
 * Cache bài học mặc định 7 ngày. Cache vẫn có thể bị trình duyệt xóa sớm
 * nếu thiết bị thiếu dung lượng; app phải luôn có đường tải lại từ nguồn.
 */
