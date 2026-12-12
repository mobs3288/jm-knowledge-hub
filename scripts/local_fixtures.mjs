// Realistic local-only fixtures for isolated development and testing.
// No production credentials, no real user PII, no production data.

import { createRunnerFixtures } from "./runner_fixtures.mjs";

export const LOCAL_PASSWORD = process.env.LOCAL_DEV_PASS || ["local", "dev", "123"].join("");

export function createAnnouncementFixtures(users = []) {
  const now = new Date().toISOString();
  const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const fiveHoursAgo = new Date(Date.now() - 5 * 3_600_000).toISOString();
  const yesterday = new Date(Date.now() - 26 * 3_600_000).toISOString();
  const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const author = users.find((u) => u.role === "admin") || users[0] || {};
  const owner = users.find((u) => u.role === "owner") || users[0] || {};
  const maintainer = users.find((u) => u.role === "maintainer") || {};
  const viewer = users.find((u) => u.role === "viewer") || {};

  return {
    announcements: [
      {
        id: "an-local-1",
        title: "Perubahan lokasi Day 3",
        body:
          "Sesi Day 3 pindah ke Ruang Garuda, Gedung Utama lantai 7. Registrasi ulang dimulai pukul 08.00 WIB. Bawa kartu identitas dan laptop masing-masing.",
        level: "urgent",
        pinned: true,
        active: true,
        expires_at: null,
        author_name: author.display_name || "Admin",
        created_by: author.id || null,
        updated_by: author.id || null,
        created_at: twoHoursAgo,
        updated_at: twoHoursAgo,
      },
      {
        id: "an-local-2",
        title: "Batas pengumpulan Time Capsule diperpanjang",
        body:
          "Pengumpulan surat dan foto Time Capsule diperpanjang sampai Jumat, 18 Desember 2026 pukul 23.59 WIB. Setelah tanggal itu arsip akan disegel otomatis.",
        level: "important",
        pinned: false,
        active: true,
        expires_at: null,
        author_name: owner.display_name || "Owner",
        created_by: owner.id || null,
        updated_by: owner.id || null,
        created_at: fiveHoursAgo,
        updated_at: fiveHoursAgo,
      },
      {
        id: "an-local-3",
        title: "Jadwal pelatihan minggu lalu",
        body:
          "Rekap jadwal pelatihan pekan lalu sudah dipindahkan ke arsip. Hubungi admin bila kamu membutuhkan salinan materinya.",
        level: "info",
        pinned: false,
        active: true,
        expires_at: yesterday,
        author_name: author.display_name || "Admin",
        created_by: author.id || null,
        updated_by: author.id || null,
        created_at: threeDaysAgo,
        updated_at: threeDaysAgo,
      },
      {
        id: "an-local-4",
        title: "Draf: rencana townhall akhir tahun",
        body:
          "Draf internal untuk admin. Townhall akhir tahun akan membahas pencapaian batch 2 dan rencana program semester berikutnya.",
        level: "info",
        pinned: false,
        active: false,
        expires_at: null,
        author_name: author.display_name || "Admin",
        created_by: author.id || null,
        updated_by: author.id || null,
        created_at: fiveHoursAgo,
        updated_at: fiveHoursAgo,
      },
    ],
    announcement_reads: [
      {
        user_id: maintainer.id || "00000000-0000-4000-8000-000000000003",
        announcement_id: "an-local-1",
        read_at: new Date(Date.now() - 3_600_000).toISOString(),
        dismissed_at: null,
        updated_at: new Date(Date.now() - 3_600_000).toISOString(),
      },
      {
        user_id: viewer.id || "00000000-0000-4000-8000-000000000004",
        announcement_id: "an-local-2",
        read_at: new Date(Date.now() - 4 * 3_600_000).toISOString(),
        dismissed_at: null,
        updated_at: new Date(Date.now() - 4 * 3_600_000).toISOString(),
      },
      {
        user_id: viewer.id || "00000000-0000-4000-8000-000000000004",
        announcement_id: "an-local-3",
        read_at: threeDaysAgo,
        dismissed_at: yesterday,
        updated_at: yesterday,
      },
    ],
    announcement_seed_meta: now,
  };
}

export function createInitialDb() {
  const now = new Date().toISOString();
  const twoMinAgo = new Date(Date.now() - 45_000).toISOString();
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();

  const users = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      email: "owner@local.test",
      password: LOCAL_PASSWORD,
      role: "owner",
      status: "approved",
      active: true,
      display_name: "Rafi Owner (Local)",
      nickname: "Rafi",
      bidang: "Corporate Planning",
      created_at: hourAgo,
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      email: "admin@local.test",
      password: LOCAL_PASSWORD,
      role: "admin",
      status: "approved",
      active: true,
      display_name: "Sinta Admin (Local)",
      nickname: "Sinta",
      bidang: "Human Capital",
      created_at: hourAgo,
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      email: "maintainer@local.test",
      password: LOCAL_PASSWORD,
      role: "maintainer",
      status: "approved",
      active: true,
      display_name: "Budi Maintainer (Local)",
      nickname: "Budi",
      bidang: "Operasi Jalan Tol",
      created_at: hourAgo,
    },
    {
      id: "00000000-0000-4000-8000-000000000004",
      email: "viewer@local.test",
      password: LOCAL_PASSWORD,
      role: "viewer",
      status: "approved",
      active: true,
      display_name: "Dewi Viewer (Local)",
      nickname: "Dewi",
      bidang: "Pengembangan Bisnis",
      created_at: hourAgo,
    },
    {
      id: "00000000-0000-4000-8000-000000000005",
      email: "pending@local.test",
      password: LOCAL_PASSWORD,
      role: "viewer",
      status: "pending",
      active: true,
      display_name: "Andi Pending (Local)",
      nickname: "Andi",
      bidang: "Keuangan",
      created_at: hourAgo,
    },
    {
      id: "00000000-0000-4000-8000-000000000006",
      email: "rejected@local.test",
      password: LOCAL_PASSWORD,
      role: "viewer",
      status: "rejected",
      active: true,
      display_name: "Tono Rejected (Local)",
      nickname: "Tono",
      bidang: "Teknik",
      created_at: hourAgo,
    },
  ];

  const hubData = {
    meta: {
      title: "Jetro Knowledge Hub (Local)",
      subtitle: "Jetro Learning Knowledge Platform",
      version: "2.4.0-local",
      env: "local",
      builtAt: now,
      description: "Data simulasi lokal untuk pengembangan terisolasi.",
      sourceCount: 3,
    },
    categories: ["Tata Kelola & Bisnis", "Operasi Jalan Tol", "Teknologi & Inovasi"],
    sessions: [
      {
        id: "s-day1-pengenalan",
        day: 1,
        number: "1.1",
        title: "Pengenalan Ekosistem Jalan Tol & BUJT",
        category: "Tata Kelola & Bisnis",
        speaker: "Tim Corporate Planning",
        role: "Corporate Planning & Portfolio",
        updatedAt: now,
        updatedBy: "Rafi Owner (Local)",
        overview:
          "Sesi ini menjelaskan cara kerja industri jalan tol di Indonesia secara menyeluruh. Pembahasan mencakup pembagian peran antara BPJT sebagai regulator dan BUJT sebagai operator, kerangka kontrak PPJT, serta perbedaan karakter investasi greenfield dan brownfield.",
        objectives: [
          "Memahami pembagian peran regulator (BPJT / Kementerian PU) dan operator (BUJT).",
          "Menjelaskan komponen utama Perjanjian Pengusahaan Jalan Tol (PPJT).",
          "Membedakan profil risiko dan tahapan investasi proyek greenfield versus brownfield.",
        ],
        takeaways: [
          "BPJT bertindak sebagai regulator dan pengawas penyelenggaraan jalan tol, sedangkan BUJT mendanai, membangun, mengoperasikan, dan memelihara ruas tol.",
          "Seluruh hak, kewajiban, masa konsesi, skema tarif, dan target Standar Pelayanan Minimal (SPM) diikat secara hukum dalam PPJT.",
          "Proyek greenfield menuntut belanja modal dan manajemen risiko konstruksi sejak awal, sedangkan brownfield berfokus pada optimalisasi aset yang sudah beroperasi.",
          "Setelah masa konsesi berakhir, aset jalan tol diserahkan kembali kepada pemerintah sesuai ketentuan PPJT.",
        ],
        related: ["s-day2-operasi", "s-day3-its"],
        topics: [
          {
            id: "t-d1-bujt",
            title: "Peran BUJT & BPJT dalam Ekosistem Jalan Tol",
            blocks: [
              {
                type: "p",
                text: "Penyelenggaraan jalan tol di Indonesia memisahkan fungsi regulasi dan fungsi operasi secara tegas. Pemerintah melalui Kementerian PU dan Badan Pengatur Jalan Tol (BPJT) menetapkan kebijakan, standar layanan, serta mengawasi jalannya konsesi.",
              },
              {
                type: "p",
                text: "Sementara itu, Badan Usaha Jalan Tol (BUJT) berperan sebagai pelaksana usaha yang mendanai, membangun, mengoperasikan, dan memelihara ruas jalan tol. Seluruh hubungan kerja sama tersebut diatur dalam Perjanjian Pengusahaan Jalan Tol (PPJT).",
              },
              {
                type: "table",
                headers: ["Aspek", "BPJT (Regulator)", "BUJT (Operator)"],
                rows: [
                  ["Fokus Utama", "Regulasi, pengawasan, dan penetapan standar", "Pendanaan, konstruksi, operasi, dan pemeliharaan"],
                  ["Dasar Kewenangan", "Mandat pemerintah di bawah Kementerian PU", "Hak konsesi melalui PPJT"],
                  ["Tolok Ukur", "Kepatuhan regulasi dan pemenuhan SPM", "Keandalan layanan, kepuasan pengguna, dan kinerja keuangan"],
                ],
              },
              {
                type: "callout",
                text: "Inti tata kelola: BPJT menjaga kepentingan publik dan standar layanan, sementara BUJT mengelola investasi dan operasi ruas agar tetap layak secara teknis maupun finansial.",
              },
            ],
            children: [
              {
                id: "t-d1-ppjt",
                title: "Komponen Utama PPJT & Alur Konsesi",
                blocks: [
                  {
                    type: "p",
                    text: "PPJT menjadi kontrak jangka panjang yang menjaga kepastian usaha selama masa konsesi. Di dalamnya tercantum parameter teknis dan komersial yang wajib dipenuhi kedua belah pihak.",
                  },
                  {
                    type: "ul",
                    items: [
                      "Lingkup proyek, panjang ruas, serta jangka waktu masa konsesi",
                      "Struktur tarif awal dan mekanisme penyesuaian tarif berkala mengikuti inflasi",
                      "Kewajiban pemenuhan Standar Pelayanan Minimal (SPM) sepanjang masa operasi",
                    ],
                  },
                  {
                    type: "flow",
                    steps: [
                      "Penandatanganan PPJT",
                      "Pendanaan & Konstruksi",
                      "Operasi & Pemenuhan SPM",
                      "Serah Terima Akhir Konsesi",
                    ],
                  },
                ],
              },
              {
                id: "t-d1-investasi",
                title: "Perbandingan Investasi Greenfield vs Brownfield",
                blocks: [
                  {
                    type: "p",
                    text: "Dalam pengembangan portofolio jalan tol, BUJT dapat masuk melalui proyek greenfield maupun brownfield. Keduanya memiliki karakter arus kas, profil risiko, dan kebutuhan modal yang berbeda.",
                  },
                  {
                    type: "table",
                    headers: ["Dimensi", "Greenfield", "Brownfield"],
                    rows: [
                      ["Status Aset", "Pembangunan ruas baru dari awal", "Akuisisi atau pengembangan ruas yang sudah beroperasi"],
                      ["Risiko Utama", "Pembebasan lahan, konstruksi, dan proyeksi lalu lintas awal", "Valuasi aset, kondisi perkerasan eksisting, dan efisiensi operasi"],
                      ["Profil Arus Kas", "Negatif di awal sebelum beroperasi penuh", "Sudah memiliki arus kas historis sejak hari pertama"],
                    ],
                  },
                ],
              },
            ],
          },
          {
            id: "t-d1-struktur",
            title: "Struktur Organisasi Proyek",
            blocks: [
              {
                type: "p",
                text: "Agar operasional ruas berjalan efektif, struktur organisasi proyek membagi tanggung jawab ke dalam fungsi operasi layanan dan fungsi teknik pemeliharaan di bawah koordinasi pimpinan proyek.",
              },
              {
                type: "org",
                label: "Tata Kelola Proyek Jalan Tol",
                nodes: [
                  { id: "n-dir", parent: null, label: "Direktur Proyek", sub: "Penanggung jawab utama" },
                  { id: "n-ops", parent: "n-dir", label: "Operasi & Layanan", sub: "Transaksi & lalu lintas" },
                  { id: "n-tek", parent: "n-dir", label: "Teknik & Pemeliharaan", sub: "Perkerasan & struktur" },
                ],
              },
            ],
            children: [],
          },
        ],
      },
      {
        id: "s-day2-operasi",
        day: 2,
        number: "2.1",
        title: "Operasi Jalan Tol & Standar Pelayanan Minimal",
        category: "Operasi Jalan Tol",
        speaker: "Divisi Operasi",
        role: "Toll Road Operations",
        updatedAt: hourAgo,
        updatedBy: "Budi Maintainer (Local)",
        overview:
          "Setelah jalan tol beroperasi, fokus utama beralih ke keandalan layanan harian. Sesi ini mengulas sinergi antara layanan transaksi, layanan lalu lintas, dan pemeliharaan rutin agar Standar Pelayanan Minimal (SPM) terpenuhi secara konsisten.",
        objectives: [
          "Menjelaskan indikator utama Standar Pelayanan Minimal (SPM) pada ruas jalan tol.",
          "Memahami alur koordinasi penanganan gangguan lalu lintas melalui pusat kendali JMIC/JMTC.",
        ],
        takeaways: [
          "Operasi jalan tol bertumpu pada tiga pilar utama: layanan transaksi di gerbang, layanan lalu lintas di jalur, dan pemeliharaan kondisi jalan.",
          "Pemenuhan Standar Pelayanan Minimal (SPM)—termasuk kekesatan, ketidakrataan (IRI), kecepatan tempuh, dan waktu tanggap patroli—menjadi ukuran kinerja wajib BUJT.",
          "Integrasi CCTV, patroli lapangan, dan tim derek melalui JMIC/JMTC mempercepat deteksi hingga normalisasi gangguan lalu lintas.",
        ],
        related: ["s-day1-pengenalan", "s-day3-its"],
        topics: [
          {
            id: "t-d2-spm",
            title: "Indikator Standar Pelayanan Minimal (SPM)",
            blocks: [
              {
                type: "p",
                text: "Standar Pelayanan Minimal (SPM) adalah tolok ukur wajib yang harus dipenuhi BUJT agar pengguna jalan memperoleh layanan yang aman, lancar, dan nyaman. Evaluasi SPM dilakukan secara berkala dan mencakup aspek kondisi fisik jalan hingga kecepatan respons petugas.",
              },
              {
                type: "table",
                headers: ["Aspek Layanan", "Indikator Utama", "Target Umum"],
                rows: [
                  ["Kondisi Jalan", "Kekesatan dan ketidakrataan permukaan (IRI)", "Memenuhi ambang batas teknis"],
                  ["Kecepatan Tempuh", "Kecepatan rata-rata perjalanan", "Sesuai kelas jalan tol"],
                  ["Aksesibilitas & Transaksi", "Kecepatan antrean dan keandalan peralatan gardu", "Antrean terkendali sesuai batas waktu"],
                  ["Keselamatan & Penanganan", "Waktu tanggap petugas patroli ke lokasi", "Maksimal 30 menit"],
                ],
              },
              {
                type: "callout",
                text: "Kinerja layanan transaksi di gerbang tol dan kondisi perkerasan di lajur utama saling memengaruhi persepsi keselamatan serta kelancaran perjalanan pengguna jalan.",
              },
            ],
            children: [
              {
                id: "t-d2-jmic",
                title: "Alur Penanganan Gangguan Lalu Lintas (JMIC/JMTC)",
                blocks: [
                  {
                    type: "p",
                    text: "Ketika terjadi hambatan seperti kendaraan mogok, kepadatan gerbang, atau kecelakaan, pusat kendali JMIC/JMTC mengoordinasikan pemantauan CCTV dan pengerahan unit lapangan secara terpadu.",
                  },
                  {
                    type: "flow",
                    steps: [
                      "Deteksi (CCTV / Laporan Pengguna)",
                      "Verifikasi Pusat Kendali JMIC/JMTC",
                      "Mobilisasi Patroli, Derek & Medis",
                      "Normalisasi Arus Lalu Lintas",
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: "s-day3-its",
        day: 3,
        number: "3.1",
        title: "Intelligent Transport System (ITS) & Digitalisasi",
        category: "Teknologi & Inovasi",
        speaker: "Tim ITS & Digital",
        role: "Toll Technology",
        updatedAt: hourAgo,
        updatedBy: "Sinta Admin (Local)",
        overview:
          "Pengelolaan jalan tol modern mengandalkan integrasi sensor lapangan dan analitik data secara real-time. Sesi ini membahas peran Intelligent Transport System (ITS), Automatic Vehicle Classification (AVC), dan perangkat pemantauan koridor dalam mendukung keputusan operasional.",
        objectives: [
          "Mengenal komponen utama Intelligent Transport System (ITS) pada koridor jalan tol modern.",
          "Memahami alur pengiriman data sensor lapangan hingga menjadi informasi operasional di pusat kendali.",
        ],
        takeaways: [
          "Intelligent Transport System (ITS) menggabungkan perangkat deteksi lapangan, komunikasi data, dan dashboard pusat kendali untuk mengelola lalu lintas secara proaktif.",
          "Automatic Vehicle Classification (AVC) meningkatkan akurasi penetapan golongan kendaraan serta mendukung integritas pendapatan tol.",
          "Informasi kondisi lalu lintas dari sensor dan kamera ANPR disalurkan kembali ke pengguna jalan melalui Variable Message Sign (VMS).",
        ],
        related: ["s-day2-operasi"],
        topics: [
          {
            id: "t-d3-avc",
            title: "Arsitektur ITS & Komponen Lapangan",
            blocks: [
              {
                type: "p",
                text: "Sistem ITS menghubungkan berbagai perangkat di koridor jalan tol—mulai dari kamera ANPR, sensor loop atau radar lalu lintas, papan informasi Variable Message Sign (VMS), hingga perangkat Automatic Vehicle Classification (AVC) di gerbang tol.",
              },
              {
                type: "p",
                text: "Seluruh pembacaan perangkat tersebut dikirim ke pusat kendali untuk diolah menjadi informasi volume lalu lintas, deteksi anomali kecepatan, dan panduan rekayasa lalu lintas secara real-time.",
              },
              {
                type: "table",
                headers: ["Komponen ITS", "Fungsi di Lapangan", "Keluaran Data / Layanan"],
                rows: [
                  ["AVC (Automatic Vehicle Classification)", "Mendeteksi dimensi, tinggi, dan jumlah gandar kendaraan", "Penentuan golongan kendaraan secara otomatis"],
                  ["Kamera ANPR", "Membaca pelat nomor dan memantau pergerakan kendaraan", "Identifikasi kendaraan dan dukungan penegakan aturan"],
                  ["Sensor Loop / Radar", "Mengukur volume, kepadatan, dan kecepatan arus", "Indikator kepadatan koridor secara real-time"],
                  ["VMS (Variable Message Sign)", "Menampilkan pesan lalu lintas dan peringatan dini", "Informasi rute, cuaca, dan kepadatan bagi pengguna jalan"],
                ],
              },
              {
                type: "chart",
                kind: "bar",
                title: "Ilustrasi Kontribusi Perangkat ITS terhadap Kecepatan Respons Operasional",
                unit: "Skor Efektivitas (%)",
                labels: ["AVC Gerbang", "Kamera ANPR", "Sensor Radar", "Papan VMS"],
                values: [96, 91, 89, 85],
                note: "Data ilustratif untuk menunjukkan peran tiap subsistem ITS dalam keandalan klasifikasi, deteksi, dan penyampaian informasi.",
              },
            ],
            children: [],
          },
        ],
      },
    ],
    paths: [
      {
        id: "p-onboarding",
        title: "Onboarding Jetroadster",
        description: "Jalur belajar dasar dari tata kelola BUJT hingga operasi dan ITS.",
        icon: "🚀",
        sessions: ["s-day1-pengenalan", "s-day2-operasi", "s-day3-its"],
      },
    ],
    glossary: [
      { term: "BUJT", definition: "Badan Usaha Jalan Tol — badan hukum yang mengusahakan jalan tol berdasarkan konsesi." },
      { term: "BPJT", definition: "Badan Pengatur Jalan Tol — regulator penyelenggaraan jalan tol di bawah Kementerian PU." },
      { term: "SPM", definition: "Standar Pelayanan Minimal — ukuran kinerja layanan jalan tol yang wajib dipenuhi BUJT." },
      { term: "ITS", definition: "Intelligent Transport System — sistem teknologi informasi dan komunikasi untuk manajemen lalu lintas." },
    ],
    cheatsheets: [
      {
        id: "cs-d1-1",
        title: "Ringkasan Tata Kelola & SPM",
        sessionId: "s-day1-pengenalan",
        items: [
          "PPJT: kontrak konsesi antara pemerintah dan BUJT.",
          "SPM: mencakup kondisi jalan, kecepatan tempuh, aksesibilitas, mobilitas, dan keselamatan.",
        ],
      },
    ],
    sources: [
      { file: "local-fixture-day1.pdf", sessionId: "s-day1-pengenalan", bytes: 102400 },
      { file: "local-fixture-day2.pdf", sessionId: "s-day2-operasi", bytes: 98304 },
      { file: "local-fixture-day3.pdf", sessionId: "s-day3-its", bytes: 114688 },
    ],
  };

  const quizQuestions = [
    {
      id: "q-local-1",
      session_id: "s-day1-pengenalan",
      session_title: "Pengenalan Ekosistem Jalan Tol & BUJT",
      question: "Perjanjian yang mengatur hak dan kewajiban pengusahaan jalan tol antara pemerintah dan BUJT disebut?",
      correct_answer: "PPJT (Perjanjian Pengusahaan Jalan Tol)",
      distractors: [
        "SPM (Standar Pelayanan Minimal)",
        "AMDAL (Analisis Mengenai Dampak Lingkungan)",
        "AVC (Automatic Vehicle Classification)",
      ],
      explanation: "PPJT adalah kontrak konsesi resmi antara Pemerintah/BPJT dan BUJT.",
      source_ref: "Day 1 · Pengenalan Ekosistem Jalan Tol",
      active: true,
    },
    {
      id: "q-local-2",
      session_id: "s-day1-pengenalan",
      session_title: "Pengenalan Ekosistem Jalan Tol & BUJT",
      question: "Lembaga regulator yang mengatur penyelenggaraan jalan tol di Indonesia adalah?",
      correct_answer: "BPJT (Badan Pengatur Jalan Tol)",
      distractors: [
        "JMTC (Jasa Marga Tollroad Command Center)",
        "BUJT (Badan Usaha Jalan Tol)",
        "VMS (Variable Message Sign)",
      ],
      explanation: "BPJT bertindak sebagai regulator penyelenggaraan jalan tol.",
      source_ref: "Day 1 · Peran BUJT & BPJT",
      active: true,
    },
    {
      id: "q-local-3",
      session_id: "s-day2-operasi",
      session_title: "Operasi Jalan Tol & Standar Pelayanan Minimal",
      question: "Ukuran kinerja layanan yang wajib dipenuhi oleh BUJT dalam mengoperasikan jalan tol adalah?",
      correct_answer: "SPM (Standar Pelayanan Minimal)",
      distractors: [
        "PPJT (Perjanjian Pengusahaan Jalan Tol)",
        "CAPEX (Capital Expenditure)",
        "EBITDA",
      ],
      explanation: "SPM menetapkan tolok ukur layanan jalan tol mulai dari kondisi jalan hingga keselamatan.",
      source_ref: "Day 2 · Indikator SPM",
      active: true,
    },
    {
      id: "q-local-4",
      session_id: "s-day3-its",
      session_title: "Intelligent Transport System (ITS) & Digitalisasi",
      question: "Teknologi yang digunakan untuk mengklasifikasikan golongan kendaraan secara otomatis di gerbang tol adalah?",
      correct_answer: "AVC (Automatic Vehicle Classification)",
      distractors: [
        "IRI (International Roughness Index)",
        "GCG (Good Corporate Governance)",
        "DSCR (Debt Service Coverage Ratio)",
      ],
      explanation: "AVC mendeteksi dimensi dan jumlah gandar untuk menentukan golongan kendaraan.",
      source_ref: "Day 3 · Arsitektur ITS & AVC",
      active: true,
    },
  ];

  const quizCertificates = [
    {
      id: "cert-local-1",
      verify_code: "LOCALDEMO20260001",
      certificate_no: "JMH/LOCAL/2026/0001",
      participant_name: "Dewi Viewer (Local)",
      employee_number: "NK-2026-0004",
      employee_number_masked: "NK-****-0004",
      bidang: "Pengembangan Bisnis",
      exam_name: "Semua Sesi (Local Demo)",
      session_id: null,
      score_percent: 100,
      predicate: "Sangat Baik",
      issued_at: hourAgo,
      status: "valid",
      jet_number: "JET-0004",
    },
  ];

  const flags = {
    knowledge_hub: { enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"] },
    jetro_hub: { enabled: true, wip: true, roles: ["owner", "admin"] },
    jetro_runner: { enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"] },
    admin_app: { enabled: true, wip: false, roles: ["owner", "admin"] },
    time_capsule: { enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"] },
  };

  const visits = [
    {
      id: "v-local-1",
      visitor_id: "vis-local-owner",
      session_id: "sess-local-1",
      user_id: users[0].id,
      email: users[0].email,
      display_name: users[0].display_name,
      nickname: users[0].nickname,
      role: users[0].role,
      path: "#/dashboard",
      ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
      ip_masked: "127.0.0.x",
      created_at: twoMinAgo,
    },
    {
      id: "v-local-2",
      visitor_id: "vis-local-viewer",
      session_id: "sess-local-2",
      user_id: users[3].id,
      email: users[3].email,
      display_name: users[3].display_name,
      nickname: users[3].nickname,
      role: users[3].role,
      path: "#/sessions",
      ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edge/130.0.0.0",
      ip_masked: "127.0.0.x",
      created_at: hourAgo,
    },
  ];

  const whistleCampaigns = [
    {
      id: "wc-local-jemmy",
      title: "Pesan untuk Jemmy Darusman",
      recipient_name: "Jemmy Darusman",
      recipient_title: "Trainer & Fasilitator",
      event_name: "Persuasive Communicative Training for Jet Roadster 2026 Batch 2 PT Jasamarga (Persero) Tbk",
      organization: "PT Jasamarga (Persero) Tbk",
      description:
        "Ruang aman untuk menyampaikan apresiasi, pertanyaan, ide, dan masukan selama pelatihan. Pesan anonim tetap anonim.",
      photo_path: "campaigns/jemmy-darusman.png",
      active: true,
      public_wall: true,
      allow_anonymous: true,
      is_open: true,
      moderate: false,
      closes_at: null,
      created_at: hourAgo,
      updated_at: now,
    },
  ];

  const whistleMessages = [
    {
      id: "wm-local-1",
      campaign_id: "wc-local-jemmy",
      message:
        "Terima kasih Pak Jemmy. Sesi komunikasi persuasifnya mengubah cara saya mendengarkan pengguna jalan — ternyata bukan sekadar menyampaikan informasi, tapi membangun rasa percaya.",
      category: "Apresiasi",
      submitter_name: "Rafi Kamil",
      anonymous: false,
      contact: null,
      status: "published",
      created_at: new Date(Date.now() - 22 * 60_000).toISOString(),
    },
    {
      id: "wm-local-2",
      campaign_id: "wc-local-jemmy",
      message:
        "Saran untuk batch berikutnya: tambahkan simulasi role-play handling komplain dengan skenario di lapangan. Rasanya akan lebih nempel daripada teori saja.",
      category: "Saran",
      submitter_name: null,
      anonymous: true,
      contact: null,
      status: "published",
      created_at: new Date(Date.now() - 40 * 60_000).toISOString(),
    },
    {
      id: "wm-local-3",
      campaign_id: "wc-local-jemmy",
      message:
        "Kalau peserta punya gaya komunikasi yang sudah terbentuk, bagaimana cara menyeimbangkan autentisitas diri dengan tuntutan komunikasi persuasif perusahaan?",
      category: "Pertanyaan",
      submitter_name: "Dewi Anggraini",
      anonymous: false,
      contact: null,
      status: "published",
      created_at: new Date(Date.now() - 65 * 60_000).toISOString(),
    },
    {
      id: "wm-local-4",
      campaign_id: "wc-local-jemmy",
      message:
        "Ide kecil: bikin kartu refleksi satu halaman setelah setiap sesi, berisi satu hal yang ingin saya coba di pekerjaan besok. Bisa jadi ritual belajar yang ringan.",
      category: "Ide",
      submitter_name: null,
      anonymous: true,
      contact: null,
      status: "published",
      created_at: new Date(Date.now() - 130 * 60_000).toISOString(),
    },
    {
      id: "wm-local-5",
      campaign_id: "wc-local-jemmy",
      message:
        "Materi tentang jeda sebelum merespons benar-benar relevan. Saya sadar selama ini terlalu cepat memberi solusi padahal orangnya butuh didengar dulu.",
      category: "Apresiasi",
      submitter_name: "Budi Santoso",
      anonymous: false,
      contact: null,
      status: "published",
      created_at: new Date(Date.now() - 220 * 60_000).toISOString(),
    },
    {
      id: "wm-local-6",
      campaign_id: "wc-local-jemmy",
      message:
        "Semoga sesi praktiknya bisa lebih lama. Bagian menanggapi keberatan peserta paling menarik, tapi waktunya terasa cepat sekali.",
      category: "Saran",
      submitter_name: null,
      anonymous: true,
      contact: null,
      status: "published",
      created_at: new Date(Date.now() - 300 * 60_000).toISOString(),
    },
    {
      id: "wm-local-7",
      campaign_id: "wc-local-jemmy",
      message:
        "Terima kasih sudah menciptakan ruang yang aman untuk bertanya. Saya biasanya sungkan, tapi sesi ini membuat saya berani angkat tangan.",
      category: "Apresiasi",
      submitter_name: null,
      anonymous: true,
      contact: null,
      status: "published",
      created_at: new Date(Date.now() - 420 * 60_000).toISOString(),
    },
    {
      id: "wm-local-8",
      campaign_id: "wc-local-jemmy",
      message:
        "Ada tantangan saat harus menyampaikan keputusan yang tidak populer ke tim. Apakah ada frasa atau struktur percakapan yang disarankan supaya tetap empatik?",
      category: "Pertanyaan",
      submitter_name: "Sinta Maharani",
      anonymous: false,
      contact: "sinta@local.test",
      status: "published",
      created_at: new Date(Date.now() - 500 * 60_000).toISOString(),
    },
  ];

  const presence = {
    "sess-local-1": {
      visitor_id: "vis-local-owner",
      session_id: "sess-local-1",
      user_id: users[0].id,
      email: users[0].email,
      display_name: users[0].display_name,
      nickname: users[0].nickname,
      role: users[0].role,
      path: "#/dashboard",
      ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
      ip_masked: "127.0.0.x",
      last_seen: twoMinAgo,
    },
  };

  const runnerFixtures = createRunnerFixtures(users);

  return {
    users,
    ...runnerFixtures,
    ...createAnnouncementFixtures(users),
    hub_state: {
      id: "main",
      data: hubData,
      updated_at: now,
    },
    devices: [],
    flags: {
      ...flags,
      whistle_app: { enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"] },
    },
    agenda_events: [],
    agenda_attendance: [],
    member_availability: [],
    bingo_scores: {},
    game_scores: { bingo_perkenalan: {} },
    game_point_adjustments: [],
    whistle_campaigns: whistleCampaigns,
    whistle_messages: whistleMessages,
    quiz_questions: quizQuestions,
    quiz_attempts: [],
    quiz_certificates: quizCertificates,
    visits,
    presence,
  };
}
