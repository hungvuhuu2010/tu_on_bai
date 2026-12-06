    /**
     * TỰ ÔN BÀI - GOOGLE APPS SCRIPT API
     *
     * Kiến trúc:
     * Google Drive
     * └── CSDL_webapp_Tu_on_bai/
     *     ├── 00_CONFIG/
     *     │   ├── MON_HOC (Google Sheet)
     *     │   └── CHU_DE (Google Sheet)
     *     ├── 01_TOAN/
     *     ├── 02_VAT_LI/
     *     ├── 03_HOA_HOC/
     *     ├── 04_SINH_HOC/
     *     │   └── 01_TE_BAO_NHAN_THUC/
     *     │       ├── images/
     *     │       │   ├── knowledge/
     *     │       │   └── questions/
     *     │       ├── HE_THONG_KIEN_THUC (Google Sheet)
     *     │       └── NGAN_HANG_CAU_HOI (Google Sheet)
     *     └── 99_SHARED/
     *
     * LƯU Ý:
     * - Apps Script đọc Google Sheets bằng SpreadsheetApp.
     * - Nếu đang có .xlsx trên Drive, hãy mở/chuyển file đó thành Google Sheets
     *   trước khi dùng API này.
     */

    const CONFIG = {
      ROOT_FOLDER_ID: '15Ctc9_pFTldqSfDhDkvgZ-p6-CgZ2s0c',
      CONFIG_FOLDER_NAME: '00_CONFIG',
      SUBJECT_FILE_NAME: 'MON_HOC',
      TOPIC_FILE_NAME: 'CHU_DE',
      KNOWLEDGE_FILE_NAME: 'HE_THONG_KIEN_THUC',
      QUESTION_FILE_NAME: 'NGAN_HANG_CAU_HOI',

      KNOWLEDGE_SHEET_NAME: 'KNOWLEDGE',
      QUESTION_SHEET_NAME: 'QUESTIONS',

      CACHE_SECONDS: 15
    };

    function doGet(e) {
      
      const callback = e && e.parameter ? e.parameter.callback : '';

      try {
        const action = (e && e.parameter && e.parameter.action) || 'health';
        console.log('[APP SCRIPT] doGet nhận action:', action);
        console.log('[APP SCRIPT] request parameters:', JSON.stringify(e && e.parameter ? e.parameter : {}));


        
        
        let data;

        switch (action) {
          case 'health':
            data = {service: 'Tự Ôn Bài API', status: 'ok', time: new Date().toISOString()};
            break;
          case 'analyzeExamDescription':
            data = analyzeExamDescription_(required_(e, 'description'));
            break;
          case 'generatePracticeQuestions':
            data = generatePracticeQuestions_(
              required_(e, 'topic_id'),
              e.parameter.section_ids || '[]',
              e.parameter.count || 10,
              false,
              e.parameter.topic_name || '',
              e.parameter.keyword || ''
            );
            break;

          case 'getSubjects':
            data = getSubjects_();
            break;
          case 'getTopics':
            data = getTopics_(required_(e, 'subject_id'));
            break;
          case 'getKnowledgeList':
            data = getKnowledgeList_(required_(e, 'lesson_id'));
            break;
          case 'getKnowledgeAll':
            data = getKnowledgeAll_(required_(e, 'lesson_id'));
            break;
          case 'getTopicInfo':
            data = getTopicInfo_(required_(e, 'lesson_id'));
            break;
          case 'getQuestionCounts':
            data = getQuestionCounts_(required_(e, 'lesson_id'));
            break;
          case 'getKnowledgeDetail':
            data = getKnowledgeDetail_(required_(e, 'lesson_id'), required_(e, 'knowledge_id'));
            break;
          case 'getNextQuestion':
            data = getNextQuestion_(required_(e, 'lesson_id'), e.parameter.exclude_ids || '');
            break;
          case 'getQuestionPool':
            data = getQuestionPool_(
              required_(e, 'lesson_id'),
              e.parameter.exclude_ids || '',
              e.parameter.limit || 15
            );
            break;
          default:
            throw new Error('Action không được hỗ trợ: ' + action);
        }

        return outputResponse_({ok: true, data: data}, callback);
      } catch (error) {
        return outputResponse_({ok: false, error: error.message || String(error)}, callback);
      }
    }


    function outputResponse_(payload, callback) {
      const name = String(callback || '').trim();

      if (name && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(name)) {
        return ContentService
          .createTextOutput(name + '(' + JSON.stringify(payload) + ');')
          .setMimeType(ContentService.MimeType.JAVASCRIPT);
      }

      return json_(payload);
    }



    function json_(payload) {
      return ContentService
        .createTextOutput(JSON.stringify(payload))
        .setMimeType(ContentService.MimeType.JSON);
    }

    function required_(e, name) {
      const value = e && e.parameter ? e.parameter[name] : '';
      if (!value) throw new Error('Thiếu tham số: ' + name);
      return String(value).trim();
    }

    function getRootFolder_() {
      if (!CONFIG.ROOT_FOLDER_ID || CONFIG.ROOT_FOLDER_ID.indexOf('DAN_FOLDER_ID_') === 0) {
        throw new Error('Chưa cấu hình CONFIG.ROOT_FOLDER_ID trong Code.gs');
      }
      return DriveApp.getFolderById(CONFIG.ROOT_FOLDER_ID);
    }

    function getChildFolder_(parent, folderName) {
      const wanted = String(folderName || '').trim().toLocaleLowerCase();
      const folders = parent.getFolders();

      while (folders.hasNext()) {
        const folder = folders.next();
        if (folder.getName().trim().toLocaleLowerCase() === wanted) {
          return folder;
        }
      }

      throw new Error('Không tìm thấy thư mục: ' + folderName);
    }



    function getFileByName_(folder, fileName) {
      const wanted = String(fileName || '').trim().toLocaleLowerCase();
      const files = folder.getFiles();

      while (files.hasNext()) {
        const file = files.next();
        if (file.getName().trim().toLocaleLowerCase() === wanted) {
          return file;
        }
      }

      throw new Error(
        'Không tìm thấy file "' + fileName + '" trong thư mục "' + folder.getName() + '"'
      );
    }


    function openSheetFile_(folder, fileName) {
      const file = getFileByName_(folder, fileName);
      if (file.getMimeType() !== MimeType.GOOGLE_SHEETS) {
        throw new Error(
          'File "' + fileName + '" chưa phải Google Sheets. ' +
          'Hãy chuyển/đổi .xlsx thành Google Sheets trước.'
        );
      }
      return SpreadsheetApp.openById(file.getId());
    }

    function sheetValues_(spreadsheet, sheetName) {
      const sheet = spreadsheet.getSheetByName(sheetName);
      if (!sheet) throw new Error('Không tìm thấy sheet "' + sheetName + '" trong ' + spreadsheet.getName());
      const values = sheet.getDataRange().getValues();
      if (!values.length) return [];
      return values;
    }

    function rowsToObjects_(values) {
      if (values.length < 2) return [];
      const headers = values[0].map(h => String(h).trim());
      return values.slice(1).filter(row => row.some(v => v !== '' && v !== null)).map(row => {
        const obj = {};
        headers.forEach((h, i) => obj[h] = row[i] === null ? '' : row[i]);
        return obj;
      });
    }

    function isActive_(value) {
      if (value === '' || value === null || value === undefined) return true;
      const s = String(value).trim().toLowerCase();
      return !['false', '0', 'no', 'inactive', 'off'].includes(s);
    }

    function num_(value, fallback = 999999) {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    }

    function getSubjects_() {
      const cache = CacheService.getScriptCache();
      const cached = cache.get('subjects');
      if (cached) return JSON.parse(cached);

      const root = getRootFolder_();
      const configFolder = getChildFolder_(root, CONFIG.CONFIG_FOLDER_NAME);
      const ss = openSheetFile_(configFolder, CONFIG.SUBJECT_FILE_NAME);
      const rows = rowsToObjects_(sheetValues_(ss, ss.getSheets()[0].getName()));

      const result = rows
        .filter(r => isActive_(r.active))
        .sort((a, b) => num_(a.order_no) - num_(b.order_no))
        .map(r => ({
          id: String(r.subject_id || '').trim(),
          name: String(r.subject_name || '').trim(),
          folder_name: String(r.folder_name || '').trim(),
          order_no: num_(r.order_no, 0),
          active: true,
          icon: String(r.icon || '').trim(),
          desc: String(r.description || r.desc || '').trim()
        }))
        .filter(r => r.id && r.name);

      cache.put('subjects', JSON.stringify(result), CONFIG.CACHE_SECONDS);
      return result;
    }

    function getTopics_(subjectId) {
      subjectId = String(subjectId || '').trim();
      if (!subjectId) throw new Error('Thiếu subject_id khi tải danh sách bài học.');

      const cache = CacheService.getScriptCache();
      const key = 'lessons_' + subjectId;
      const cached = cache.get(key);
      if (cached) return JSON.parse(cached);

      const subjects = getSubjects_();
      const subject = subjects.find(s => String(s.id).trim() === subjectId);
      if (!subject) throw new Error('Không tìm thấy môn học: ' + subjectId);
      if (!subject.folder_name) {
        throw new Error('Môn học "' + subject.name + '" chưa có folder_name trong MON_HOC.');
      }

      const root = getRootFolder_();
      const subjectFolder = getChildFolder_(root, subject.folder_name);
      const ss = openSheetFile_(subjectFolder, CONFIG.TOPIC_FILE_NAME);
      const sheet = ss.getSheetByName('CHU_DE') || ss.getSheets()[0];
      const rows = rowsToObjects_(sheetValues_(ss, sheet.getName()));

      const result = rows
        .filter(r => {
          const rowSubjectId = String(r.subject_id || '').trim();
          return (!rowSubjectId || rowSubjectId === subjectId) && isActive_(r.active);
        })
        .sort((a, b) => num_(a.order_no) - num_(b.order_no))
        .map(r => ({
          id: String(r.lesson_id || '').trim(),
          lesson_id: String(r.lesson_id || '').trim(),
          subject_id: subjectId,
          parent_topic_id: String(r.parent_topic_id || r.parent_id || r.topic_parent_id || r.parentTopicId || '').trim(),
          name: String(r.topic_name || '').trim(),
          topic_name: String(r.topic_name || '').trim(),
          folder_name: String(r.folder_name || '').trim(),
          chapter: String(r.chapter || '').trim(),
          keywords: String(r.keywords || '').trim(),
          desc: String(r.description || r.desc || '').trim(),
          order_no: num_(r.order_no, 0),
          active: true
        }))
        .filter(r => r.lesson_id && r.name);

      cache.put(key, JSON.stringify(result), CONFIG.CACHE_SECONDS);
      return result;
    }

    function findTopic_(lessonId) {
      const subjects = getSubjects_();

      for (const subject of subjects) {
        let lessons;
        try {
          lessons = getTopics_(subject.id);
        } catch (error) {
          const message = String(error && error.message || error);
          if (message.includes('Không tìm thấy file') && message.includes('CHU_DE')) {
            continue;
          }
          throw error;
        }

        const lesson = lessons.find(item =>
          String(item.lesson_id || item.id) === String(lessonId)
        );
        if (lesson) return { subject, topic: lesson };
      }

      throw new Error('Không tìm thấy lesson_id: ' + lessonId +
        '. Kiểm tra lesson_id trong bảng CHU_DE của môn học.');
    }




    function getTopicFolder_(lessonId) {
      const info = findTopic_(lessonId);
      const root = getRootFolder_();
      const subjectFolder = getChildFolder_(root, info.subject.folder_name);
      const lessons = getTopics_(info.subject.id);
      const path = [];
      const visited = {};
      let current = info.topic;

      while (current) {
        const currentId = String(current.lesson_id || current.id || '').trim();
        if (!currentId) {
          throw new Error('Bài học có lesson_id rỗng khi xác định đường dẫn thư mục.');
        }
        if (visited[currentId]) {
          throw new Error('Phát hiện vòng lặp parent_topic_id tại: ' + currentId);
        }
        visited[currentId] = true;
        path.push(current);

        const parentId = String(current.parent_topic_id || '').trim();
        if (!parentId) break;

        current = lessons.find(item =>
          String(item.lesson_id || item.id || '').trim() === parentId
        );
        if (!current) {
          throw new Error('Không tìm thấy bài học cha "' + parentId +
            '" của lesson_id "' + currentId + '" trong CHU_DE.');
        }
      }


      path.reverse();
      let folder = subjectFolder;
      path.forEach(node => {
        folder = getChildFolder_(folder, node.folder_name);
      });
      return { folder, subject: info.subject, lesson: info.topic };
    }





    function readKnowledgeRows_(topicId) {
      const info = getTopicFolder_(topicId);
      const ss = openSheetFile_(info.folder, CONFIG.KNOWLEDGE_FILE_NAME);
      const sheetName = ss.getSheetByName(CONFIG.KNOWLEDGE_SHEET_NAME)
        ? CONFIG.KNOWLEDGE_SHEET_NAME : ss.getSheets()[0].getName();
      return {info, rows: rowsToObjects_(sheetValues_(ss, sheetName))};
    }

    function getKnowledgeList_(topicId) {
      const cache = CacheService.getScriptCache();
      const key = 'knowledge_list_' + topicId;
      const cached = cache.get(key);
      if (cached) return JSON.parse(cached);
      const source = readKnowledgeRows_(topicId);
      const result = source.rows.filter(r => isActive_(r.active))
        .sort((a,b) => num_(a.order_no) - num_(b.order_no))
        .map(r => ({
          id: String(r.knowledge_id || r.id || '').trim(),
          topic_id: String(r.topic_id || '').trim(),
          order_no: num_(r.order_no, 0),
          title: String(r.title || '').trim(),
          summary: String(r.summary || '').trim(),
          keywords: String(r.keywords || '').trim()
        })).filter(r => r.id && r.title);
      cache.put(key, JSON.stringify(result), CONFIG.CACHE_SECONDS);
      return result;
    }

    function getKnowledgeAll_(topicId) {
      const cache = CacheService.getScriptCache();
      const key = 'knowledge_all_json_images_v3_' + topicId;

      const cached = cache.get(key);

      if (cached) return JSON.parse(cached);

      const source = readKnowledgeRows_(topicId);

      const result = source.rows
        .filter(r => isActive_(r.active))
        .sort((a, b) => num_(a.order_no) - num_(b.order_no))
        .map(r => {
          const knowledgeId = String(r.knowledge_id || r.id || '').trim();
          const imagePathValue = r.image_file || r.image_path || r.images || r.image || r.image_url || '';
          const imageUrls = buildImageUrls_(source.info.folder, imagePathValue, 'knowledge');


          return {
            id: knowledgeId,
            topic_id: String(r.topic_id || '').trim(),
            order_no: num_(r.order_no, 0),
            title: String(r.title || '').trim(),
            summary: String(r.summary || '').trim(),
            content: String(r.content || '').trim(),
            image_urls: imageUrls,
            // Tương thích các logic cũ: chỉ lấy ảnh đầu tiên, không xử lý cả ô nhiều dòng.
            image: imageUrls[0] ? imageUrls[0].url : '',

            keywords: String(r.keywords || '').trim()
          };
        })

        .filter(r => r.id && r.title);

      cache.put(key, JSON.stringify(result), CONFIG.CACHE_SECONDS);
      return result;
    }

    function getKnowledgeDetail_(topicId, knowledgeId) {
      const cache = CacheService.getScriptCache();
      const key = 'knowledge_detail_json_images_v3_' + topicId + '_' + knowledgeId;

      const cached = cache.get(key);
      if (cached) return JSON.parse(cached);
      const source = readKnowledgeRows_(topicId);
      const row = source.rows.find(r => isActive_(r.active) && String(r.knowledge_id || r.id || '').trim() === knowledgeId);
      if (!row) throw new Error('Không tìm thấy knowledge_id: ' + knowledgeId);
      const imagePathValue = row.image_file || row.image_path || row.images || row.image || row.image_url || '';
      const imageUrls = buildImageUrls_(source.info.folder, imagePathValue, 'knowledge');
      const result = {
        id: knowledgeId,
        topic_id: String(row.topic_id || '').trim(),
        order_no: num_(row.order_no, 0),
        title: String(row.title || '').trim(),
        summary: String(row.summary || '').trim(),
        content: String(row.content || '').trim(),
        image_urls: imageUrls,
        // Tương thích ảnh đơn cũ.
        image: imageUrls[0] ? imageUrls[0].url : '',

        keywords: String(row.keywords || '').trim()
      };
      cache.put(key, JSON.stringify(result), CONFIG.CACHE_SECONDS);
      return result;
    }

    function readQuestionRows_(topicId) {
      const info = getTopicFolder_(topicId);
      const ss = openSheetFile_(info.folder, CONFIG.QUESTION_FILE_NAME);
      const sheetName = ss.getSheetByName(CONFIG.QUESTION_SHEET_NAME)
        ? CONFIG.QUESTION_SHEET_NAME : ss.getSheets()[0].getName();
      return {info, rows: rowsToObjects_(sheetValues_(ss, sheetName))};
    }

    

    function normalizeExcludeIds_(raw) {
      if (!raw) return [];
      return [...new Set(String(raw).split(',').map(s => s.trim()).filter(Boolean))].slice(-5);
    }

    // ==========================================
    // 3. THAY THẾ rowToQuestion_() HIỆN TẠI
    // Đọc 6 lựa chọn A-F và interaction_json
    // ==========================================

    function rowToQuestion_(row, index, topicId, topicFolder) {
      const options = [
        String(row.option_a ?? row.a ?? '').trim(),
        String(row.option_b ?? row.b ?? '').trim(),
        String(row.option_c ?? row.c ?? '').trim(),
        String(row.option_d ?? row.d ?? '').trim(),
        String(row.option_e ?? row.e ?? '').trim(),
        String(row.option_f ?? row.f ?? '').trim()
      ];

      const questionType = String(
        row.question_type || 'multiple_choice'
      ).trim();

      const interaction = parseInteractionJSON_(
        row.interaction_json
      );

      return {
        id: String(row.question_id || ('Q' + (index + 1))).trim(),
        topic_id: String(row.topic_id || topicId || '').trim(),

        // Giữ lại tên type để tương thích với code cũ
        type: questionType,

        q: String(
          row.question_text || row.question || row.q || ''
        ).trim(),

        // Giữ nguyên trường a, nhưng nay có tối đa 6 lựa chọn
        a: options,

        // Giữ nguyên đáp án c để không làm hỏng luồng cũ
        c: parseCorrectOption_(
          row.correct_option ?? row.answer ?? row.correct
        ),

        explanation: String(row.explanation || '').trim(),
        difficulty: String(row.difficulty || '').trim(),
        image: buildImageUrl_(topicFolder, row.image_file || row.image_path, 'questions'),


        // Trường mới dành cho hệ thống câu hỏi đa dạng
        interaction: interaction,
        interactionValid: validateInteraction_(
          interaction,
          questionType
        )
      };
    }



    function getQuestionPool_(topicId, rawExcludeIds, limit) {
        const excludeIds = normalizeExcludeIds_(rawExcludeIds);

        const max = Math.max(
          1,
          Math.min(Number(limit) || 15, 30)
        );

        const source = readQuestionRows_(topicId);

        const candidates = source.rows
          .filter(row => isActive_(row.active))
          .map((row, index) =>
            rowToQuestion_(
              row,
              index,
              topicId,
              source.info.folder
            )
          )
          .filter(question =>
            isQuestionUsable_(question)
            && !excludeIds.includes(question.id)
          );

        // Xáo trộn ở server để frontend chỉ nhận một nhóm câu hỏi
        for (let i = candidates.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const temp = candidates[i];
          candidates[i] = candidates[j];
          candidates[j] = temp;
      }

        const questions = candidates.slice(0, max);

        return {
          questions: questions,
          available: candidates.length,
          excluded: excludeIds
        };
      }





    function getNextQuestion_(topicId, rawExcludeIds) {
      const excludeIds = normalizeExcludeIds_(rawExcludeIds);
      const source = readQuestionRows_(topicId);

      const candidates = source.rows
        .filter(row => isActive_(row.active))
        .map((row, index) =>
          rowToQuestion_(row, index, topicId, source.info.folder)
        )
        .filter(question =>
          isQuestionUsable_(question)
          && !excludeIds.includes(question.id)
        );

      if (!candidates.length) {
        return {
          question: null,
          available: 0,
          excluded: excludeIds,
          message: 'Không còn câu hỏi phù hợp sau khi loại 5 câu gần nhất.'
        };
      }

      return {
        question: candidates[
          Math.floor(Math.random() * candidates.length)
        ],
        available: candidates.length,
        excluded: excludeIds
      };
    }


    function parseCorrectOption_(value) {
      if (value === null || value === undefined || value === '') return -1;
      if (typeof value === 'number') {
        if (value >= 0 && value <= 3) return Math.floor(value);
        if (value >= 1 && value <= 4) return Math.floor(value - 1);
      }

      const s = String(value).trim().toUpperCase();
      const map = {A: 0, B: 1, C: 2, D: 3, '1': 0, '2': 1, '3': 2, '4': 3};
      return Object.prototype.hasOwnProperty.call(map, s) ? map[s] : -1;
    }

    // Đọc JSON ảnh: [{path, alt}, ...]. Vẫn hỗ trợ dữ liệu ảnh cũ (đường dẫn đơn / nhiều dòng).
    function buildImageUrls_(topicFolder, imageData, imageType) {
      let items = [];
      if (Array.isArray(imageData)) {
        items = imageData;
      } else {
        const raw = String(imageData || '').trim();
        if (!raw) return [];
        if (raw.startsWith('[') || raw.startsWith('{')) {
          try {
            const parsed = JSON.parse(raw);
            items = Array.isArray(parsed) ? parsed : [parsed];
          } catch (err) {
            throw new Error('JSON ảnh không hợp lệ: ' + err.message);
          }
        } else {
          items = raw.split(/\r?\n/).map(path => path.trim()).filter(Boolean);
        }
      }

      return items.map(item => {
        const path = item && typeof item === 'object'
          ? String(item.path || item.file || item.url || item.image_url || item.src || '').trim()
          : String(item || '').trim();
        const alt = item && typeof item === 'object'
          ? String(item.alt || '').trim()
          : '';
        if (!path) return null;
        const url = buildImageUrl_(topicFolder, path, imageType);
        return url ? { url, alt } : null;
      }).filter(Boolean);
    }

    

    function buildImageUrl_(topicFolder, imageFile, imageType) {
      const path = String(imageFile || '').trim();
      if (!path) return '';

      // Mặc định ảnh kiến thức nằm trong images/knowledge.
      // Ảnh câu hỏi phải truyền imageType = 'questions'.
      const type = String(imageType || 'knowledge').trim().toLowerCase();
      const parts = path.split('/').map(part => part.trim()).filter(Boolean);

      if (!parts.length) return '';

      let folder = topicFolder;

      // Chỉ nhập tên file: tự tìm trong images/{knowledge|questions}.
      if (parts.length === 1) {
        folder = getChildFolder_(topicFolder, 'images');
        folder = getChildFolder_(folder, type);
        const file = getFileByName_(folder, parts[0]);
        return directFileUrl_(file);
      }

      // Nếu người dùng nhập knowledge/ten-anh.png hoặc questions/ten-anh.png,
      // tự bổ sung thư mục images ở phía trước.
      if (parts[0].toLowerCase() === 'knowledge' ||
          parts[0].toLowerCase() === 'questions') {
        parts.unshift('images');
      }

      // Nếu nhập images/knowledge/... hoặc images/questions/...,
      // giữ nguyên đường dẫn tương đối từ thư mục chủ đề.
      for (let i = 0; i < parts.length - 1; i++) {
        folder = getChildFolder_(folder, parts[i]);
      }

      const file = getFileByName_(folder, parts[parts.length - 1]);
      return directFileUrl_(file);
    }




    function directFileUrl_(file) {
      // Cách đơn giản cho ảnh public/link-sharing.
      // Khi triển khai thực tế, có thể thay bằng endpoint proxy ảnh nếu muốn
      // giữ quyền riêng tư của file.
      return 'https://lh3.googleusercontent.com/d/' + file.getId();
    }

    function parseInteractionJSON_(value) {
      if (!value) {
        return null;
      }

      try {
        const data = JSON.parse(value);

        if (!data || typeof data !== "object") {
          return null;
        }

        return data;

      } catch (error) {
        console.error("Lỗi interaction_json:", error);
        return null;
      }
    }

    // ==========================================
    // 1. ĐỌC interaction_json
    // Đặt các hàm này ở ngoài rowToQuestion_() trong Code.gs
    // ==========================================

    function parseInteractionJSON_(value) {
      if (value === null || value === undefined || value === '') {
        return null;
      }

      // Phòng trường hợp dữ liệu đã là object
      if (typeof value === 'object') {
        return value;
      }

      try {
        return JSON.parse(String(value));
      } catch (error) {
        console.error('interaction_json không hợp lệ:', error);
        return null;
      }
    }

    // ==========================================
    // 2. KIỂM TRA interaction_json
    // ==========================================

    function validateInteraction_(data, questionType) {
      if (!data || typeof data !== 'object') {
        return false;
      }

      if (data.type !== questionType) {
        return false;
      }

      // Fill blank dùng blanks[].accepted_answers, không cần data.answer.
      if (questionType === 'fill_blank') {
        if (!Array.isArray(data.blanks) || data.blanks.length < 1) {
          return false;
        }

        const blankIds = data.blanks.map(blank => String(blank?.id || '').trim());
        return blankIds.every((id, index) =>
          id && blankIds.indexOf(id) === index
        ) && data.blanks.every(blank =>
          Array.isArray(blank.accepted_answers)
          && blank.accepted_answers.length >= 1
          && blank.accepted_answers.every(answer =>
            typeof answer === 'string' && answer.trim() !== ''
          )
        );
      }


      // Các loại câu còn lại vẫn phải có answer như trước.
      if (questionType === 'true_false') {
        return Array.isArray(data.statements)
          && data.statements.length >= 1
          && data.statements.every(statement =>
            statement
            && String(statement.id || '').trim() !== ''
            && String(statement.text || '').trim() !== ''
            && typeof statement.correct === 'boolean'
          );
      }

      // Các dạng còn lại cần có answer.
      if (!data.answer) {
        return false;
      }
      const answer = data.answer;



      switch (questionType) {
        case 'single_choice':
          return Array.isArray(data.options)
            && data.options.length >= 2
            && Array.isArray(answer.correct)
            && answer.correct.length === 1
            && answer.correct.every(id =>
              data.options.some(option => option.id === id)
            );

        case 'multiple_choice':
          return Array.isArray(data.options)
            && data.options.length >= 2
            && Array.isArray(answer.correct)
            && answer.correct.length >= 1
            && answer.correct.every(id =>
              data.options.some(option => option.id === id)
            );

        case 'matching': {
                  if (!Array.isArray(data.group_a) || data.group_a.length < 1
                      || !Array.isArray(data.group_b) || data.group_b.length < 1
                      || !Array.isArray(answer.pairs)
                      || answer.pairs.length !== data.group_a.length) {
                    return false;
                  }

                  const idsA = data.group_a.map(item => String(item?.id || '').trim());
                  const idsB = data.group_b.map(item => String(item?.id || '').trim());
                  const pairA = answer.pairs.map(pair => String(pair?.a || '').trim());
                  const pairB = answer.pairs.map(pair => String(pair?.b || '').trim());

                  const validItemsA = data.group_a.every(item =>
                    String(item?.id || '').trim() !== ''
                    && String(item?.text || '').trim() !== ''
                  );
                  const validItemsB = data.group_b.every(item =>
                    String(item?.id || '').trim() !== ''
                    && String(item?.text || '').trim() !== ''
                  );

                  return validItemsA && validItemsB
                    && idsA.length === new Set(idsA).size
                    && idsB.length === new Set(idsB).size
                    && pairA.length === new Set(pairA).size
                    && pairA.every(id => idsA.includes(id))
                    && pairB.every(id => idsB.includes(id));
                }


        case 'number':
          return typeof answer.value === 'number'
            && Number.isFinite(answer.value)
            && typeof answer.tolerance === 'number'
            && Number.isFinite(answer.tolerance)
            && answer.tolerance >= 0;

        case 'fill_blank':
          // Fill blank đã được kiểm tra ở phần đầu hàm.
          return true;

        case 'ordering': {
          if (!Array.isArray(data.items) ||
              data.items.length < 2 ||
              !Array.isArray(answer.correct_order) ||
              answer.correct_order.length !== data.items.length) {
            return false;
          }

          const itemIds = data.items.map(item => item.id);
          const orderedIds = answer.correct_order;

          // Mỗi phần tử phải xuất hiện đúng một lần trong thứ tự đáp án
          return itemIds.length === new Set(itemIds).size
            && orderedIds.length === new Set(orderedIds).size
            && orderedIds.every(id => itemIds.includes(id));
        }

        default:
          return false;
      }
    }

    function isQuestionUsable_(q) {
      if (!q || !q.q) {
        return false;
      }

      // Các dạng câu hỏi mới: chỉ cần interaction_json hợp lệ
      if (q.interactionValid === true) {
        return true;
      }

      // Tương thích ngược với ngân hàng trắc nghiệm cũ
      // Chỉ áp dụng cho dạng multiple_choice cũ.
      if (q.type === 'multiple_choice') {
        return Array.isArray(q.a)
          && q.a.some(Boolean)
          && Number.isInteger(q.c)
          && q.c >= 0
          && q.c < q.a.length
          && Boolean(q.a[q.c]);
      }

      return false;
    }

function getTopicInfo_(topicId) {
  const info = getTopicFolder_(topicId);
  const ss = openSheetFile_(info.folder, CONFIG.QUESTION_FILE_NAME);
  const sheetName = ss.getSheetByName('TOPIC_INFO') ? 'TOPIC_INFO' : '';
  if (!sheetName) return [];

  return rowsToObjects_(sheetValues_(ss, sheetName))
    .filter(row => row.topic_id && isActive_(row.active))
    .sort((a, b) => num_(a.order_no) - num_(b.order_no))
    .map(row => ({
      topic_id: String(row.topic_id || '').trim(),
      topic_name: String(row.topic_name || '').trim(),
      order_no: num_(row.order_no, 0),
      description: String(row.description || '').trim(),
      active: true
    }));
}

function getQuestionCounts_(topicId) {
  const source = readQuestionRows_(topicId);
  const counts = {};

  source.rows
    .filter(row => isActive_(row.active))
    .forEach(row => {
      const sectionId = String(row.topic_id || '').trim();
      if (sectionId) counts[sectionId] = (counts[sectionId] || 0) + 1;
    });

  return counts;
}

function generatePracticeQuestions_(topicId, rawSectionIds, rawCount, skipQuestionBank, rawTopicName, rawKeyword){
  // xem tham số nhận được
  console.log("[APP SCRIPT] generatePracticeQuestions_ - Tham số nhận được");
  console.log("topicId:", topicId);
  console.log("rawSectionIds:", rawSectionIds);
  console.log("rawCount:", rawCount);
  console.log("skipQuestionBank:", skipQuestionBank);
  console.log("rawTopicName:", rawTopicName);
  console.log("rawKeyword:", rawKeyword);
  console.groupEnd();


  const startedAt = Date.now();
  topicId = String(topicId || '').trim();
  if (!topicId) throw new Error('Thiếu topic_id khi tạo câu hỏi AI.');

  let sectionIds;
  try {
    sectionIds = JSON.parse(String(rawSectionIds || '[]'));
  } catch (error) {
    throw new Error('section_ids không phải JSON hợp lệ.');
  }
  sectionIds = Array.isArray(sectionIds)
    ? sectionIds.map(id => String(id || '').trim()).filter(Boolean)
    : [];
  sectionIds = Array.from(new Set(sectionIds));
  const topicName = String(rawTopicName || '').trim();
  const keyword = String(rawKeyword || '').trim();
  const keywordMode = Boolean(keyword);
  // Keyword mode dùng topicId làm ID hợp lệ cho topic_id của câu hỏi AI.
  // Không sử dụng checkbox/sectionIds và không đọc ngân hàng câu hỏi.
  if (keywordMode) {
      sectionIds = [topicId];
      skipQuestionBank = true;
  }
  if (!sectionIds.length) throw new Error('Vui lòng chọn ít nhất một đề mục kiến thức.');

  const count = Math.max(1, Math.min(Number(rawCount) || 10, 20));
  
  
  const selectedSet = new Set(sectionIds);
  const knowledge = keywordMode
      ? []
      : getKnowledgeAll_(topicId).filter(row => {
          const sectionId = String(row.lesson_id || row.topic_id || '').trim();
          return selectedSet.has(sectionId) || selectedSet.has('other');
      });

  if (!keywordMode && !knowledge.length) {
      throw new Error('Không tìm thấy nội dung kiến thức của các đề mục đã chọn để AI tạo câu hỏi.');
  }

  const knowledgeText = keywordMode
      ? ''
      : knowledge.map(row => row.title || '')
          .filter(title => title.trim())
          .join('\n')
          .slice(0, 26000);


  // Chế độ thử nghiệm: bỏ qua hoàn toàn việc đọc ngân hàng câu hỏi.
  const bankSamples = skipQuestionBank ? [] : (() => {
    const source = readQuestionRows_(topicId);
    return source.rows
      .filter(row => isActive_(row.active))
      .filter(row => selectedSet.has(String(row.lesson_id || row.topic_id || '').trim()) || selectedSet.has('other'))
      .map(row => ({
        type: String(row.question_type || '').trim(),
        question: String(row.question_text || row.question || '').trim()
      }))
      .filter(row => row.question)
      .slice(0, 12);
  })();


  const systemPrompt = [
    'Bạn là chuyên gia xây dựng câu hỏi tự ôn tập bằng tiếng Việt.',
    
    keywordMode
      ? 'Khi có từ khóa, được sử dụng kiến thức phổ thông phù hợp để xây dựng câu hỏi; phải bám sát tên bài học và từ khóa, không mở rộng lan man.'
      : 'Chỉ sử dụng nội dung kiến thức được cung cấp để xây dựng câu hỏi; không tự bổ sung dữ kiện ngoài nguồn.',

    'Trả về DUY NHẤT JSON hợp lệ, không Markdown, không giải thích bên ngoài JSON, đúng dạng {"questions":[...]}.',
    'Mỗi câu hỏi phải có topic_id, question_text, question_type, interaction, explanation, difficulty.',
    'question_type và interaction.type phải trùng nhau; chỉ sử dụng: single_choice, multiple_choice, true_false, number, fill_blank, ordering, matching.',
    'Ưu tiên câu hỏi đa dạng, tránh lặp lại cùng một ý; có câu nhận biết, thông hiểu và vận dụng.',
    'Với 10 câu, cố gắng sử dụng đủ 7 loại; các câu còn lại phân bổ cho single_choice, multiple_choice hoặc true_false.',
    'Mỗi câu phải có explanation ngắn gọn, rõ ràng và dựa trên kiến thức nguồn.',
    'topic_id phải trùng với một ID được cung cấp; mỗi câu gắn đúng đề mục kiến thức.',
    'Không tạo hình ảnh, không sử dụng HTML, không tạo câu hỏi thiếu dữ kiện hoặc có đáp án mơ hồ.',
    'Công thức khoa học và biểu thức toán học phải viết bằng LaTeX, đặt trong cặp dấu $...$.',
    'MẪU CẤU TRÚC interaction:',
    'single_choice: {"type":"single_choice","options":[{"id":"A","text":"..."},{"id":"B","text":"..."},{"id":"C","text":"..."},{"id":"D","text":"..."}],"answer":{"correct":["B"]}}',
    'multiple_choice: {"type":"multiple_choice","options":[{"id":"A","text":"..."},{"id":"B","text":"..."},{"id":"C","text":"..."},{"id":"D","text":"..."}],"answer":{"correct":["A","C"]},"grading":{"mode":"exact"}}',
    'true_false: {"type":"true_false","statements":[{"id":"a","text":"...","correct":true},{"id":"b","text":"...","correct":false},{"id":"c","text":"...","correct":true},{"id":"d","text":"...","correct":false}]}',
    'number: {"type":"number","answer":{"value":15,"tolerance":0},"unit":"","grading":{"unit_required":false}}',
    'fill_blank: {"type":"fill_blank","text":"...{{BLANK1}}...{{BLANK2}}...","blanks":[{"id":"BLANK1","accepted_answers":["..."],"case_sensitive":false,"trim":true},{"id":"BLANK2","accepted_answers":["..."],"case_sensitive":false,"trim":true}]}',
    'ordering dạng sắp xếp thứ tự: {"type":"ordering","items":[{"id":"I1","text":"..."},{"id":"I2","text":"..."},{"id":"I3","text":"..."}],"answer":{"correct_order":["I2","I1","I3"]}}',
    'ordering dạng kéo thả điền vào đoạn văn: {"type":"ordering","mode":"drag_drop_fill","passage":"...{{1}}...{{2}}...{{3}}...{{4}}...","items":[{"id":"1","text":"..."},{"id":"2","text":"..."},{"id":"3","text":"..."},{"id":"4","text":"..."}],"answer":{"correct_order":["1","2","3","4"]}}',
    'matching dạng ghép một-một: {"type":"matching","group_a":[{"id":"A1","text":"..."},{"id":"A2","text":"..."}],"group_b":[{"id":"B1","text":"..."},{"id":"B2","text":"..."}],"answer":{"pairs":[{"a":"A1","b":"B2"},{"a":"A2","b":"B1"}]}}',
    'matching dạng nhiều-một: {"type":"matching","group_a":[{"id":"a1","text":"..."},{"id":"a2","text":"..."},{"id":"a3","text":"..."}],"group_b":[{"id":"b1","text":"..."},{"id":"b2","text":"..."}],"answer":{"pairs":[{"a":"a1","b":"b2"},{"a":"a2","b":"b2"},{"a":"a3","b":"b1"}]},"matching_mode":"many_to_one"}',
    'Các ID của options, items, group_a và group_b phải duy nhất trong từng danh sách. Không để lộ đáp án trong question_text hoặc nội dung lựa chọn.',
    'single_choice phải có đúng 4 lựa chọn và đúng 1 đáp án đúng.',
    'multiple_choice phải có từ 4 đến 6 lựa chọn và ít nhất 1 đáp án đúng.',
    'true_false phải có từ 3 đến 5 mệnh đề.',
    'number phải có answer.value và tolerance là kiểu số.',
    'fill_blank có từ 1 đến 4 chỗ trống (nếu chỉ có 1 câu đơn thì không quá 2 ô trống), các blank phải có tác dụng kiểm tra kiến thức thay vì chỉ đặt hình thức do tạo ngẫu nhiên. Hãy bắt chước chính xác mẫu fill_blank ở trên: trong interaction.text chỉ sử dụng marker dạng {{BLANK1}}, {{BLANK2}}, {{BLANK3}}, {{BLANK4}}. Mỗi phần tử blanks phải có accepted_answers là mảng chứa ít nhất một đáp án. interaction.text giữ nguyên câu văn và vị trí chỗ trống; question_text có thể chứa từ gợi ý trong ngoặc như (go), (walk), còn interaction.text thay vị trí cần điền bằng marker tương ứng.',
    'ordering phải có ít nhất 3 items; correct_order phải chứa đầy đủ ID của items theo thứ tự đúng.',
    'matching phải có group_a, group_b và pairs; mỗi phần tử group_a phải được ghép trong pairs. Với matching_mode là many_to_one, một phần tử group_b có thể được ghép với nhiều phần tử group_a.',
    'Đảm bảo JSON đúng cú pháp: dùng dấu nháy kép cho key và chuỗi; không có dấu phẩy thừa; không thêm nhận xét ngoài JSON.'
  ].join('\n');


  const userPrompt = keywordMode
    ? [
        'Hãy tạo đúng ' + count + ' câu hỏi.',
        'TÊN BÀI HỌC: ' + topicName,
        'TỪ KHÓA / TRỌNG TÂM: ' + keyword,
        'Được phép sử dụng kiến thức phổ thông bên ngoài dữ liệu bài học để làm rõ và mở rộng hợp lý nội dung từ khóa.',
        'Mọi câu hỏi phải tập trung trực tiếp vào từ khóa trong bối cảnh tên bài học; không hỏi lan man sang phần khác.',
        'Các topic_id được phép: ' + JSON.stringify(sectionIds),
        'Hãy trả về JSON với questions là mảng câu hỏi.'
      ].join('\n\n')
    : [
        'Hãy tạo đúng ' + count + ' câu hỏi.',
        'Các topic_id được phép: ' + JSON.stringify(sectionIds),
        //'NỘI DUNG KIẾN THỨC:', knowledgeText,
        'DANH SÁCH CHỦ ĐỀ VÀ ĐỀ MỤC ĐỊNH HƯỚNG:',
        knowledgeText,
        'YÊU CẦU: Dựa vào các tiêu đề trên để xác định phạm vi kiến thức. Chủ động vận dụng kiến thức liên quan để mở rộng nội dung và tạo câu hỏi đa dạng. Không giới hạn câu hỏi chỉ trong những thông tin được cung cấp từ tiêu đề.',
        (skipQuestionBank ? 'CHẾ ĐỘ TEST: Không sử dụng ngân hàng câu hỏi.' : 'CÂU NGÂN HÀNG ĐÃ CÓ (chỉ tham khảo để tránh trùng):'),
        (skipQuestionBank ? '' : JSON.stringify(bankSamples)),
        'Hãy trả về JSON với questions là mảng câu hỏi.'
  ].join('\n\n');

  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) throw new Error('Chưa cấu hình GEMINI_API_KEY trong Script Properties.');
  const payload = {
    systemInstruction: {parts: [{text: systemPrompt}]},
    contents: [{role: 'user', parts: [{text: userPrompt}]}],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.7,
      maxOutputTokens: 8192
    }
  };
  const model = 'gemini-3.1-flash-lite';
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {'x-goog-api-key': apiKey},
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  const statusCode = response.getResponseCode();
  const responseText = response.getContentText();
  if (statusCode < 200 || statusCode >= 300) {
    let apiMessage = responseText;
    try {
      const errorObject = JSON.parse(responseText);
      apiMessage = errorObject.error && errorObject.error.message ? errorObject.error.message : responseText;
    } catch (parseError) {}
    throw new Error('Gemini API (' + statusCode + '): ' + apiMessage);
  }

  const result = JSON.parse(responseText);
  const candidates = Array.isArray(result.candidates) ? result.candidates : [];
  if (!candidates.length) throw new Error('Gemini không trả về câu hỏi.');
  const candidate = candidates[0];
  if (candidate.finishReason === 'MAX_TOKENS') throw new Error('Gemini trả về chưa hoàn chỉnh (MAX_TOKENS).');
  if (candidate.finishReason === 'SAFETY') throw new Error('Gemini từ chối tạo câu hỏi do bộ lọc an toàn.');
  const outputText = (candidate.content?.parts || []).map(part => part.text || '').join('').trim();
  if (!outputText) throw new Error('Gemini trả về nội dung rỗng.');

  let parsed;
  try { parsed = JSON.parse(outputText); }
  catch (error) { throw new Error('Gemini trả về JSON không hợp lệ.'); }
  const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
  const validTypes = ['single_choice','multiple_choice','true_false','number','fill_blank','ordering','matching'];
  const seenTexts = new Set();
  const questions = [];
  rawQuestions.forEach((raw, index) => {
    const qText = String(raw.question_text || raw.q || '').trim();
    const type = String(raw.question_type || raw.interaction?.type || '').trim();
    const interaction = raw.interaction && typeof raw.interaction === 'object' ? raw.interaction : null;
    let sectionId = String(raw.topic_id || '').trim();
    if (!sectionIds.includes(sectionId) && sectionIds.length === 1) sectionId = sectionIds[0];
    const normalizedText = qText.toLocaleLowerCase('vi').replace(/\s+/g, ' ').trim();
    if (!qText || !interaction || !validTypes.includes(type) || interaction.type !== type
        || !sectionIds.includes(sectionId) || !validateInteraction_(interaction, type)
        || seenTexts.has(normalizedText)) return;
    seenTexts.add(normalizedText);
    const options = Array.isArray(interaction.options) ? interaction.options : [];
    const correct = Array.isArray(interaction.answer?.correct) ? interaction.answer.correct : [];
    const correctIndex = type === 'single_choice' || type === 'multiple_choice'
      ? options.findIndex(option => correct.includes(String(option.id))) : -1;
    const id = 'AI_' + Utilities.getUuid();
    questions.push({
      id, question_id: id, topic_id: sectionId,
      type, question_type: type,
      q: qText, question_text: qText,
      a: options.map(option => String(option.text || '')),
      c: correctIndex,
      interaction, interactionValid: true,
      explanation: String(raw.explanation || '').trim(),
      difficulty: String(raw.difficulty || 'thong_hieu').trim(),
      image: '', image_url: ''
    });
  });

  return {
    questions,
    requested: count,
    generated: questions.length,
    elapsed_ms: Date.now() - startedAt,
    invalid_count: Math.max(0, rawQuestions.length - questions.length)
  };
}


function analyzeExamDescription_(description) {
  description = String(description || '').trim();
  if (!description) throw new Error('Vui lòng nhập mô tả đề trước khi phân tích.');
  if (description.length > 20000) {
    throw new Error('Mô tả quá dài (giới hạn 20.000 ký tự ở bước thử text).');
  }

  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trong Script Properties.');
  }

  const schema = {
    type: 'OBJECT',
    properties: {
      subject: {type: 'STRING', nullable: true},
      grade: {type: 'STRING', nullable: true},
      curriculum: {type: 'STRING', nullable: true},
      scopeTopics: {type: 'ARRAY', items: {type: 'STRING'}},
      totalQuestions: {type: 'INTEGER', nullable: true},
      questionTypes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            type: {type: 'STRING'},
            count: {type: 'INTEGER', nullable: true},
            notes: {type: 'STRING', nullable: true}
          },
          required: ['type', 'count', 'notes']
        }
      },
      difficulty: {
        type: 'OBJECT',
        properties: {
          recognition: {type: 'NUMBER', nullable: true},
          comprehension: {type: 'NUMBER', nullable: true},
          application: {type: 'NUMBER', nullable: true},
          advancedApplication: {type: 'NUMBER', nullable: true}
        },
        required: ['recognition', 'comprehension', 'application', 'advancedApplication']
      },
      objectives: {type: 'ARRAY', items: {type: 'STRING'}},
      durationMinutes: {type: 'INTEGER', nullable: true},
      totalScore: {type: 'NUMBER', nullable: true},
      includeAnswerKey: {type: 'BOOLEAN', nullable: true},
      includeExplanations: {type: 'BOOLEAN', nullable: true},
      specialRequirements: {type: 'ARRAY', items: {type: 'STRING'}},
      missingInfo: {type: 'ARRAY', items: {type: 'STRING'}},
      assumptions: {type: 'ARRAY', items: {type: 'STRING'}},
      conflicts: {type: 'ARRAY', items: {type: 'STRING'}}
    },
    required: [
      'subject', 'grade', 'curriculum', 'scopeTopics', 'totalQuestions',
      'questionTypes', 'difficulty', 'objectives', 'durationMinutes',
      'totalScore', 'includeAnswerKey', 'includeExplanations',
      'specialRequirements', 'missingInfo', 'assumptions', 'conflicts'
    ]
  };


  const systemPrompt = [
    'Bạn là trợ lý phân tích yêu cầu tạo đề kiểm tra cho hệ thống tự học.',
    'Nhiệm vụ duy nhất: phân tích mô tả người dùng và chuẩn hóa thành Exam Specification.',
    'Khi có từ khóa, mọi câu hỏi phải bám sát từ khóa và tên bài học; không mở rộng sang chủ đề không liên quan.',
    'Không tự bịa dữ kiện mà người dùng chưa nêu.',
    'Thông tin chưa xác định phải để null, mảng tương ứng để rỗng, hoặc ghi vào missingInfo.',
    'Mọi suy luận hợp lý phải được ghi rõ trong assumptions, không giả mạo thành yêu cầu gốc.',
    'Nếu mô tả có mâu thuẫn, ghi từng mâu thuẫn vào conflicts; không tự âm thầm chọn một phương án.',
    'Tỷ lệ difficulty dùng phần trăm và tổng nên bằng 100 nếu người dùng yêu cầu phân bố.',
    'questionTypes.type ghi tên dạng câu hỏi rõ ràng; count là số câu nếu xác định được, nếu không để null.',
    'Trả về đúng JSON theo schema, không thêm văn bản ngoài cấu trúc.'
  ].join('\n');


  const payload = {
    systemInstruction: {
      parts: [{text: systemPrompt}]
    },
    contents: [
      {
        role: 'user',
        parts: [{text: 'Hãy phân tích và chuẩn hóa yêu cầu sau:\n\n' + description}]
      }
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: schema,
      temperature: 0.2,
      maxOutputTokens: 8192
    }
  };


  const model = 'gemini-3.1-flash-lite';
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
  const response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {'x-goog-api-key': apiKey},
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });


  const statusCode = response.getResponseCode();
  const responseText = response.getContentText();


  if (statusCode < 200 || statusCode >= 300) {
    let apiMessage = responseText;
    try {
      const errorObject = JSON.parse(responseText);
      apiMessage = errorObject.error && errorObject.error.message
        ? errorObject.error.message
        : responseText;
    } catch (parseError) {}
    throw new Error('Gemini API (' + statusCode + '): ' + apiMessage);
  }


  const result = JSON.parse(responseText);
  const candidates = Array.isArray(result.candidates) ? result.candidates : [];
  if (!candidates.length) {
    throw new Error('Gemini không trả về candidate nào. Có thể yêu cầu bị chặn hoặc không tạo được kết quả.');
  }

  const candidate = candidates[0];
  if (candidate.finishReason === 'MAX_TOKENS') {
    throw new Error('Gemini trả về kết quả chưa hoàn chỉnh (MAX_TOKENS). Hãy rút ngắn mô tả và thử lại.');
  }
  if (candidate.finishReason === 'SAFETY') {
    throw new Error('Gemini không thể phân tích yêu cầu do bộ lọc an toàn.');
  }

  let outputText = '';
  const parts = candidate.content && Array.isArray(candidate.content.parts)
    ? candidate.content.parts
    : [];
  parts.forEach(part => {
    if (part.text) outputText += part.text;
  });

  if (!outputText.trim()) {
    throw new Error('Không nhận được nội dung chuẩn hóa từ Gemini.');
  }

  let normalized;
  try {
    normalized = JSON.parse(outputText);
  } catch (parseError) {
    throw new Error('Gemini trả về dữ liệu không phải JSON hợp lệ. Nội dung nhận được: ' + outputText);
  }

  return normalized;
}

function docxBlobToStructuredText_(docxBlob, options) {
  options = options || {};
  const maxChars = Number(options.maxChars || 30000);
  const maxParagraphs = Number(options.maxParagraphs || 2000);


  if (!docxBlob) throw new Error('Không nhận được Blob DOCX.');
  const fileName = String(docxBlob.getName() || 'file.docx');
  if (!/\.docx$/i.test(fileName)) {
    throw new Error('Bộ đọc này chỉ nhận file .docx.');
  }

  // DOCX là gói ZIP. Chuẩn hóa MIME trước khi unzip.
  const zipBlob = docxBlob.copyBlob().setContentType('application/zip');
  const zipParts = Utilities.unzip(zipBlob);
  const zipMap = {};
  zipParts.forEach(part => {
    const name = String(part.getName() || '').replace(/^\//, '');
    if (name) zipMap[name] = part;
  });

  const documentXml = zipMap['word/document.xml'];
  if (!documentXml) {
    throw new Error('DOCX không có word/document.xml hoặc file không hợp lệ.');
  }

  const root = XmlService.parse(documentXml.getDataAsString('UTF-8')).getRootElement();
  const paragraphs = [];
  docxCollectParagraphs_(root, paragraphs, maxParagraphs);

  const output = [];
  output.push('FILE: ' + fileName);
  output.push('LOẠI: Word DOCX');
  output.push('SỐ ĐOẠN: ' + paragraphs.length);
  output.push('');

  let truncated = false;
  let text = output.join('\n');
  for (let i = 0; i < paragraphs.length; i++) {
    const pText = paragraphs[i];
    if (!pText) continue;
    const addition = (text ? '\n' : '') + pText;
    if (text.length + addition.length > maxChars) {
      const remaining = Math.max(0, maxChars - text.length);
      if (remaining > 0) text += addition.substring(0, remaining);
      truncated = true;
      break;
    }
    text += addition;
  }

  if (!text.trim()) throw new Error('Không trích xuất được văn bản từ DOCX.');
  return {
    fileName: fileName,
    paragraphCount: paragraphs.length,
    characterCount: text.length,
    truncated: truncated,
    text: text
  };
}


function docxCollectParagraphs_(element, output, maxParagraphs) {
  if (!element || output.length >= maxParagraphs) return;
  if (element.getName && element.getName() === 'p') {
    const paragraphText = docxCollectParagraphText_(element).trim();
    output.push(paragraphText);
    return;
  }
  const children = element.getChildren ? element.getChildren() : [];
  for (let i = 0; i < children.length; i++) {
    if (output.length >= maxParagraphs) break;
    docxCollectParagraphs_(children[i], output, maxParagraphs);
  }
}


function docxCollectParagraphText_(paragraphElement) {
  let text = '';
  function walk(node) {
    if (!node) return;
    const name = node.getName ? node.getName() : '';
    if (name === 't' || name === 'delText' || name === 'instrText') {
      text += node.getText ? node.getText() : '';
      return;
    }
    if (name === 'tab') {
      text += '\t';
      return;
    }
    if (name === 'br' || name === 'cr') {
      text += '\n';
      return;
    }
    const children = node.getChildren ? node.getChildren() : [];
    for (let i = 0; i < children.length; i++) walk(children[i]);
  }
  walk(paragraphElement);
  return text;
}


function xlsxBlobToStructuredText_(xlsxBlob, options) {
  options = options || {};
  const maxChars = Number(options.maxChars || 30000);
  const maxRows = Number(options.maxRows || 1000);
  const maxColumns = Number(options.maxColumns || 100);

  if (!xlsxBlob) throw new Error('Không nhận được Blob XLSX.');
  const fileName = String(xlsxBlob.getName() || 'file.xlsx');
  if (!/\.xlsx$/i.test(fileName)) {
    throw new Error('Bộ đọc này chỉ nhận file .xlsx.');
  }

  const zipBlob = xlsxBlob.copyBlob().setContentType('application/zip');
  const zipParts = Utilities.unzip(zipBlob);


  const zipMap = {};
  zipParts.forEach(part => {
    const name = String(part.getName() || '').replace(/^\//, '');
    if (name) zipMap[name] = part;
  });

  const workbookXml = zipMap['xl/workbook.xml'];
  if (!workbookXml) throw new Error('XLSX không có xl/workbook.xml hoặc file không hợp lệ.');


  const sharedStrings = [];
  if (zipMap['xl/sharedStrings.xml']) {
    const sharedRoot = XmlService.parse(zipMap['xl/sharedStrings.xml'].getDataAsString('UTF-8')).getRootElement();
    getXmlChildrenByName_(sharedRoot, 'si').forEach(si => {
      sharedStrings.push(xmlCollectText_(si));
    });
  }

  const workbookRoot = XmlService.parse(workbookXml.getDataAsString('UTF-8')).getRootElement();
  const sheetsParent = getXmlChildByName_(workbookRoot, 'sheets');
  if (!sheetsParent) throw new Error('Workbook không có danh sách worksheet.');
  const sheetNodes = getXmlChildrenByName_(sheetsParent, 'sheet');
  if (!sheetNodes.length) throw new Error('File Excel không có worksheet nào.');

  // Đọc quan hệ workbook -> worksheet file.
  const relMap = {};
  const relBlob = zipMap['xl/_rels/workbook.xml.rels'];
  if (relBlob) {
    const relRoot = XmlService.parse(relBlob.getDataAsString('UTF-8')).getRootElement();
    getXmlChildrenByName_(relRoot, 'Relationship').forEach(rel => {
      const id = xmlAttr_(rel, 'Id');
      const target = xmlAttr_(rel, 'Target');
      if (id && target) relMap[id] = normalizeXlsxPath_(target);
    });
  }

  const output = [];
  output.push('FILE: ' + fileName);
  output.push('LOẠI: Excel XLSX');
  output.push('SỐ SHEET: ' + sheetNodes.length);

  let totalChars = output.join('\n').length;
  let truncated = false;

  sheetNodes.forEach(sheetNode => {
    if (truncated) return;
    const sheetName = xmlAttr_(sheetNode, 'name') || 'Sheet';
    const relationId = xmlAttr_(sheetNode, 'id');
    const sheetPath = relMap[relationId];
    if (!sheetPath || !zipMap[sheetPath]) {
      output.push('\n[Sheet: ' + sheetName + ']');
      output.push('[Không đọc được XML worksheet: ' + (sheetPath || 'thiếu relationship') + ']');
      return;
    }

    output.push('\n===== SHEET: ' + sheetName + ' =====');
    const sheetRoot = XmlService.parse(zipMap[sheetPath].getDataAsString('UTF-8')).getRootElement();
    const sheetData = getXmlChildByName_(sheetRoot, 'sheetData');
    if (!sheetData) {
      output.push('[Sheet trống]');
      return;
    }

    const rowNodes = getXmlChildrenByName_(sheetData, 'row');
    let processedRows = 0;
    rowNodes.forEach(rowNode => {
      if (truncated || processedRows >= maxRows) return;
      processedRows++;
      const rowNumber = Number(xmlAttr_(rowNode, 'r') || processedRows);
      const cellNodes = getXmlChildrenByName_(rowNode, 'c');
      const cells = [];
      let highestColumn = 0;

      cellNodes.forEach(cellNode => {
        const cellRef = xmlAttr_(cellNode, 'r') || '';
        const colIndex = xlsxColumnIndex_(cellRef);
        if (!colIndex || colIndex > maxColumns) return;
        highestColumn = Math.max(highestColumn, colIndex);
        cells[colIndex - 1] = xlsxCellValue_(cellNode, sharedStrings);
      });

      if (!highestColumn) return;
      while (cells.length < highestColumn) cells.push('');
      const line = 'R' + rowNumber + ': ' + cells.slice(0, highestColumn).map(value => String(value ?? '').replace(/[\r\n]+/g, ' ')).join(' | ');
      if (totalChars + line.length > maxChars) {
        output.push('[Đã cắt bớt dữ liệu do vượt giới hạn ' + maxChars + ' ký tự.]');
        truncated = true;
        return;
      }
      output.push(line);
      totalChars += line.length;
    });

    if (rowNodes.length > maxRows) {
      output.push('[Sheet có ' + rowNodes.length + ' dòng; bộ đọc giới hạn ' + maxRows + ' dòng.]');
    }
  });


  const text = output.join('\n');
  return {
    fileName: fileName,
    sheetCount: sheetNodes.length,
    text: text,
    truncated: truncated,
    characterCount: text.length
  };
}


function xlsxCellValue_(cellNode, sharedStrings) {
  const type = xmlAttr_(cellNode, 't') || '';
  const valueNode = getXmlChildByName_(cellNode, 'v');
  const rawValue = valueNode ? valueNode.getText() : '';

  if (type === 's') {
    const index = Number(rawValue);
    return Number.isFinite(index) && sharedStrings[index] !== undefined ? sharedStrings[index] : rawValue;
  }
  if (type === 'inlineStr') {
    const inlineNode = getXmlChildByName_(cellNode, 'is');
    return inlineNode ? xmlCollectText_(inlineNode) : '';
  }
  if (type === 'b') return rawValue === '1' ? 'TRUE' : 'FALSE';
  if (type === 'str' || type === 'e') return rawValue;

  // Nếu ô có công thức, ưu tiên giá trị kết quả đã lưu; nếu chưa có, trả công thức.
  if (!rawValue) {
    const formulaNode = getXmlChildByName_(cellNode, 'f');
    return formulaNode ? '=' + formulaNode.getText() : '';
  }
  return rawValue;
}


function getXmlChildByName_(parent, name) {
  if (!parent) return null;
  const children = parent.getChildren();
  for (let i = 0; i < children.length; i++) {
    if (children[i].getName() === name) return children[i];
  }
  return null;
}


function getXmlChildrenByName_(parent, name) {
  if (!parent) return [];
  return parent.getChildren().filter(child => child.getName() === name);
}


function xmlCollectText_(element) {
  if (!element) return '';
  const children = element.getChildren();
  // Chỉ lấy text của node lá để tránh lặp text ở node cha.
  if (!children.length) return element.getText() || '';
  return children.map(child => xmlCollectText_(child)).join('');
}


function xmlAttr_(element, name) {
  if (!element) return '';
  const attributes = element.getAttributes();
  for (let i = 0; i < attributes.length; i++) {
    if (attributes[i].getName() === name) return attributes[i].getValue();
  }
  return '';
}


function normalizeXlsxPath_(target) {
  let path = String(target || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (path.indexOf('xl/') !== 0) path = 'xl/' + path;
  const parts = [];
  path.split('/').forEach(part => {
    if (!part || part === '.') return;
    if (part === '..') { parts.pop(); return; }
    parts.push(part);
  });
  return parts.join('/');
}


function xlsxColumnIndex_(cellReference) {
  const letters = String(cellReference || '').match(/^([A-Z]+)/i);
  if (!letters) return 0;
  let result = 0;
  const name = letters[1].toUpperCase();
  for (let i = 0; i < name.length; i++) {
    result = result * 26 + name.charCodeAt(i) - 64;
  }
  return result;
}



function testAnalyzeExamDescription_Gemini() {
  const sampleDescription = [
    'Tạo đề kiểm tra môn Toán lớp 10 về chủ đề Hàm số bậc hai.',
    'Đề gồm 20 câu trắc nghiệm, thời gian làm bài 45 phút, tổng điểm 10.',
    'Phân bố mức độ: nhận biết 30%, thông hiểu 30%, vận dụng 30%, vận dụng cao 10%.',
    'Có đáp án, không cần lời giải chi tiết.'
  ].join('\n');

  try {
    const result = analyzeExamDescription_(sampleDescription);
    Logger.log('===== GEMINI EXAM SPECIFICATION TEST: SUCCESS =====');
    Logger.log(JSON.stringify(result, null, 2));
  } catch (error) {
    Logger.log('===== GEMINI EXAM SPECIFICATION TEST: FAILED =====');
    Logger.log(error && error.stack ? error.stack : String(error));
    throw error;
  }
}


/**
 * TEST: Đọc file XLSX từ Drive để kiểm tra parser.
 * File test có thể đặt ở bất kỳ Drive nào bạn có quyền truy cập.
 * Đây chỉ là cách test; trong luồng upload thật, file sẽ được truyền từ Webapp.
 */
function testXlsxParserFromDrive() {
  const fileId = '1i2ERS70RWzfTxfN7BlClAn7V0xfIwzQ8';
  const file = DriveApp.getFileById(fileId);

  // Xuất Google Sheets gốc thành Excel XLSX trong bộ nhớ, không tạo file Drive.
  const xlsxBlob = file
    .getAs('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .setName(file.getName() + '.xlsx')
    .setContentType('application/zip');

  const result = xlsxBlobToStructuredText_(xlsxBlob, {
    maxChars: 30000,
    maxRows: 1000,
    maxColumns: 100
  });

  Logger.log('===== XLSX PARSER TEST =====');
  Logger.log('File: ' + result.fileName);
  Logger.log('Sheets: ' + result.sheetCount);
  Logger.log('Chars: ' + result.characterCount);
  Logger.log('Truncated: ' + result.truncated);
  Logger.log(result.text);
  return result;
}


function testDocxParserFromDrive() {
  const fileId = '1rB9iWYOKlspakkCdBzsy9pQgfzcixEqU';
  if (fileId === 'DOCX_FILE_ID_TEST') {
    throw new Error('Hãy thay DOCX_FILE_ID_TEST bằng ID file DOCX thử nghiệm.');
  }

  const file = DriveApp.getFileById(fileId);
  const result = docxBlobToStructuredText_(file.getBlob(), {
    maxChars: 30000,
    maxParagraphs: 2000
  });

  Logger.log('===== DOCX PARSER TEST =====');
  Logger.log('File: ' + result.fileName);
  Logger.log('Paragraphs: ' + result.paragraphCount);
  Logger.log('Chars: ' + result.characterCount);
  Logger.log('Truncated: ' + result.truncated);
  Logger.log(result.text);
  return result;
}




// =====================================================
// BỘ TEST BACKEND - CHỈ THÊM VÀO CUỐI code.gs
// Không sửa/xóa các hàm đang có.
// =====================================================

/**
 * TEST 1: Kiểm tra danh mục môn học và danh sách bài học.
 * Chạy hàm này trước.
 * Kết quả được ghi trong Execution log.
 */
function testBackendCatalog() {
  const report = [];

  function record(name, ok, detail) {
    report.push({test: name, status: ok ? 'PASS' : 'FAIL', detail: detail || ''});
    Logger.log((ok ? '[PASS] ' : '[FAIL] ') + name + ' | ' + (detail || ''));
  }

  try {
    const subjects = getSubjects_();
    record('getSubjects_', Array.isArray(subjects) && subjects.length > 0,
      'Số môn học: ' + (Array.isArray(subjects) ? subjects.length : 'không phải array'));

    if (!Array.isArray(subjects)) {
      return {tests: report, passed: 0, failed: report.length};
    }

    subjects.forEach(subject => {
      const subjectId = String(subject.id || subject.subject_id || '').trim();
      const subjectName = String(subject.name || subject.subject_name || '').trim();
      record('Môn học có ID và tên: ' + subjectId,
        Boolean(subjectId && subjectName), 'name=' + subjectName);

      if (!subjectId) return;

      try {
        const lessons = getTopics_(subjectId);
        record('getTopics_(' + subjectId + ')', Array.isArray(lessons),
          'Số bài/chủ đề: ' + (Array.isArray(lessons) ? lessons.length : 'không phải array'));

        if (Array.isArray(lessons)) {
          lessons.forEach(lesson => {
            const lessonId = String(lesson.lesson_id || lesson.id || lesson.topic_id || '').trim();
            const lessonName = String(lesson.name || lesson.topic_name || '').trim();
            record('Bài học có ID và tên: ' + lessonId,
              Boolean(lessonId && lessonName), 'name=' + lessonName);
          });
        }
      } catch (error) {
        record('getTopics_(' + subjectId + ')', false, error.message || String(error));
      }
    });
  } catch (error) {
    record('testBackendCatalog tổng', false, error.message || String(error));
  }


  const passed = report.filter(item => item.status === 'PASS').length;
  const failed = report.length - passed;
  Logger.log('===== TỔNG KẾT CATALOG: PASS ' + passed + ' | FAIL ' + failed + ' =====');
  return {tests: report, passed: passed, failed: failed};
}


/**
 * TEST 2: Kiểm tra truy lục dữ liệu của một bài học cụ thể.
 * Thay lessonId bằng ID bài học lấy từ testBackendCatalog().
 * Chạy hàm này để khoanh vùng lỗi từng tầng.
 */
function testBackendLessonRetrieval(lessonId) {
  lessonId = String(lessonId || 'toan6_1').trim();
  if (!lessonId) throw new Error('Hãy truyền lessonId vào testBackendLessonRetrieval(lessonId).');

  const report = [];
  function run(name, fn, validator) {
    try {
      const value = fn();
      const ok = validator(value);
      const detail = ok ? 'Dữ liệu trả về hợp lệ' : 'Kiểu/giá trị trả về không như mong đợi';
      report.push({test: name, status: ok ? 'PASS' : 'FAIL', detail: detail, value: value});
      Logger.log((ok ? '[PASS] ' : '[FAIL] ') + name + ' | ' + detail);
      return value;
    } catch (error) {
      report.push({test: name, status: 'FAIL', detail: error.message || String(error)});
      Logger.log('[FAIL] ' + name + ' | ' + (error.message || String(error)));
      return null;
    }
  }


  run('findTopic_(' + lessonId + ')',
    () => findTopic_(lessonId),
    value => Boolean(value && value.subject && value.topic));


  const folderInfo = run('getTopicFolder_(' + lessonId + ')',
    () => getTopicFolder_(lessonId),
    value => Boolean(value && value.folder && value.topic));


  run('getKnowledgeList_(' + lessonId + ')',
    () => getKnowledgeList_(lessonId),
    value => Array.isArray(value));


  const knowledgeAll = run('getKnowledgeAll_(' + lessonId + ')',
    () => getKnowledgeAll_(lessonId),
    value => Array.isArray(value));


  run('getTopicInfo_(' + lessonId + ')',
    () => getTopicInfo_(lessonId),
    value => Array.isArray(value));


  run('getQuestionCounts_(' + lessonId + ')',
    () => getQuestionCounts_(lessonId),
    value => Boolean(value && typeof value === 'object' && !Array.isArray(value)));


  const questionPool = run('getQuestionPool_(' + lessonId + ')',
    () => getQuestionPool_(lessonId, '', 5),
    value => Boolean(value && Array.isArray(value.questions) && typeof value.available === 'number'));


  const nextQuestion = run('getNextQuestion_(' + lessonId + ')',
    () => getNextQuestion_(lessonId, ''),
    value => Boolean(value && (value.question === null || typeof value.question === 'object')));


  // Kiểm tra tính nhất quán cơ bản giữa dữ liệu kiến thức và ngân hàng câu hỏi.
  if (Array.isArray(knowledgeAll) && questionPool && Array.isArray(questionPool.questions)) {
    Logger.log('[INFO] Bài học: ' + lessonId
      + ' | knowledge=' + knowledgeAll.length
      + ' | questions returned=' + questionPool.questions.length
      + ' | questions available=' + questionPool.available);
  }

  const passed = report.filter(item => item.status === 'PASS').length;
  const failed = report.length - passed;
  Logger.log('===== TỔNG KẾT BÀI ' + lessonId + ': PASS ' + passed + ' | FAIL ' + failed + ' =====');
  return {lesson_id: lessonId, folder: folderInfo ? 'resolved' : 'failed', tests: report, passed: passed, failed: failed};
}


/**
 * TEST 3: Quét toàn bộ bài học (có thể tốn quota/thời gian).
 * Chỉ chạy sau khi testBackendCatalog và testBackendLessonRetrieval đã ổn.
 */
function testBackendAllLessons() {
  const catalog = getSubjects_();
  const results = [];

  catalog.forEach(subject => {
    const lessons = getTopics_(subject.id) || [];
    lessons.forEach(lesson => {
      const lessonId = String(lesson.lesson_id || lesson.id || lesson.topic_id || '').trim();
      if (!lessonId) {
        results.push({subject_id: subject.id, lesson_id: '', status: 'FAIL', detail: 'Bài học thiếu ID'});
        return;
      }

      try {
        const folderInfo = getTopicFolder_(lessonId);
        const knowledge = getKnowledgeAll_(lessonId);
        const topicInfo = getTopicInfo_(lessonId);
        const counts = getQuestionCounts_(lessonId);
        const pool = getQuestionPool_(lessonId, '', 1);

        results.push({
          subject_id: subject.id,
          lesson_id: lessonId,
          lesson_name: lesson.name || lesson.topic_name || '',
          status: 'PASS',
          folder: folderInfo.folder.getName(),
          knowledge_count: Array.isArray(knowledge) ? knowledge.length : -1,
          group_count: Array.isArray(topicInfo) ? topicInfo.length : -1,
          question_group_counts: counts,
          question_available: pool.available
        });
        Logger.log('[PASS] ' + subject.id + ' / ' + lessonId
          + ' | knowledge=' + (Array.isArray(knowledge) ? knowledge.length : '?')
          + ' | question=' + pool.available);
      } catch (error) {
        results.push({
          subject_id: subject.id,
          lesson_id: lessonId,
          lesson_name: lesson.name || lesson.topic_name || '',
          status: 'FAIL',
          detail: error.message || String(error)
        });
        Logger.log('[FAIL] ' + subject.id + ' / ' + lessonId + ' | ' + (error.message || String(error)));
      }
    });
  });

  const passed = results.filter(item => item.status === 'PASS').length;
  const failed = results.length - passed;
  Logger.log('===== TỔNG KẾT TOÀN BỘ: PASS ' + passed + ' | FAIL ' + failed + ' =====');
  return {results: results, passed: passed, failed: failed};
}


// =========================================================
// 1) KIỂM TRA KẾT NỐI GEMINI (chạy hàm testGeminiConnection)
//    Không đọc dữ liệu bài học, không tạo câu hỏi thật.
// =========================================================
function testGeminiConnection() {
  const started = Date.now();
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    Logger.log('FAIL: Không tìm thấy GEMINI_API_KEY trong Script Properties.');
    return;
  }

  const model = 'gemini-3.1-flash-lite';
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
  const payload = {
    contents: [{ role: 'user', parts: [{ text: 'Trả lời đúng một từ: OK' }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 16 }
  };

  Logger.log('TEST 1: Bắt đầu gọi Gemini. Model=' + model);
  try {
    const response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    const status = response.getResponseCode();
    const body = response.getContentText();
    Logger.log('HTTP status: ' + status);
    Logger.log('Thời gian (ms): ' + (Date.now() - started));
    Logger.log('Response body: ' + body.slice(0, 4000));

    if (status >= 200 && status < 300) {
      Logger.log('PASS: Gemini API phản hồi thành công.');
    } else {
      Logger.log('FAIL: Gemini trả HTTP ' + status + '. Đọc body ở trên để biết nguyên nhân.');
    }
  } catch (err) {
    Logger.log('FAIL: UrlFetchApp gặp exception: ' + (err && err.stack ? err.stack : err));
    Logger.log('Thời gian trước lỗi (ms): ' + (Date.now() - started));
  }
}


// =========================================================
// 2) KIỂM TRA ĐẦY ĐỦ HÀM TẠO CÂU HỎI (chạy riêng)
//    Chỉ tạo 1 câu để hạn chế thời gian và lượng token.
//    Thay section ID nếu muốn test đề mục khác.
// =========================================================
function testGeneratePracticeQuestionsDirect() {
  const started = Date.now();
  const topicId = 'toan6_1';
  const sectionIds = ['stn_tap_hop'];
  const count = 1;

  Logger.log('TEST 2: Gọi trực tiếp generatePracticeQuestions_');
  Logger.log('topic_id=' + topicId + ', section_ids=' + JSON.stringify(sectionIds) + ', count=' + count);
  try {
    const result = generatePracticeQuestions_(topicId, JSON.stringify(sectionIds), count);
    Logger.log('PASS: Hàm tạo câu hỏi hoàn tất.');
    Logger.log('Tổng thời gian (ms): ' + (Date.now() - started));
    Logger.log('generated=' + (result && result.generated));
    Logger.log('requested=' + (result && result.requested));
    Logger.log('elapsed_ms=' + (result && result.elapsed_ms));
    Logger.log('Kết quả: ' + JSON.stringify(result).slice(0, 12000));
  } catch (err) {
    Logger.log('FAIL: ' + (err && err.stack ? err.stack : err));
    Logger.log('Tổng thời gian trước lỗi (ms): ' + (Date.now() - started));
  }
}


// Test tạo câu hỏi không cần ngân hàng

function testGeneratePracticeQuestionsNoBank() {
  const startedAt = Date.now();
  const topicId = 'toan6_1';
  const sectionIds = ['stn_tap_hop'];
  const count = 10;

  Logger.log('TEST: AI sinh 10 câu KHÔNG đọc ngân hàng câu hỏi');
  Logger.log('topic_id=' + topicId);
  Logger.log('section_ids=' + JSON.stringify(sectionIds));
  Logger.log('count=' + count);

  const result = generatePracticeQuestions_(topicId, JSON.stringify(sectionIds), count, true);
  Logger.log('elapsed_ms=' + (Date.now() - startedAt));
  Logger.log('generated=' + (result.generated || (result.questions || []).length));
  Logger.log('requested=' + count);
  Logger.log('result=' + JSON.stringify(result));
}

function testDoget(){
  doGet('getSubjects')
}
