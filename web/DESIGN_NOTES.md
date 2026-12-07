# Catatan desain (Warung Hangat)

Keputusan yang tidak tercakup brief `gerobox-brand-web-brief.md`, atau menyimpang darinya.

- **Tanpa Tailwind.** Proyek belum memakai Tailwind. Supaya tidak menambah dependency atau mengubah build, token tetap berupa CSS variable di `src/app/globals.css`. Kelas lama (`card`, `btn`, `badge`, `state`, `skeleton`, tabel) menjadi komponen dasarnya. Jika nanti pindah ke Tailwind, petakan variabel yang sama ke nama di brief §2 (`bg-page`, `text-ink`, dst).
- **Pemetaan kelas warna lama.** `card y` menjadi krem tua, `card g` mendapat garis kiri hijau ok, `card r` memakai latar galat. `card p/b/o` menjadi kartu kertas polos. Tombol: `btn` dan `btn black` adalah utama, `white/pink/blue/green` sekunder, `red` merusak.
- **Tombol merusak selalu dengan konfirmasi.** Tambah `confirm` pada Nonaktifkan Kampanye, Nonaktifkan Box, dan Tolak penarikan.
- **Logo PNG, bukan SVG.** Paket SVG tidak ditemukan. Dipakai PNG transparan opsi `tv-gerobak` dari brand guidelines v0.2 (ruang kosong dipangkas, gambar tidak diubah). Opsi `layar` belum punya aset. Ganti `BRAND_LOGO_EXT` di `src/config/brand.ts` setelah SVG disalin ke `public/brand/`.
- **Logo header** tinggi 40 px (lebar sekitar 132 px, di atas minimum 120 px).
- **Favicon** `src/app/icon.svg` masih placeholder huruf "g" di kotak aksen (TODO ganti ikon final).
- **Tabel di HP (≤ 640 px)** menjadi kartu. Label tiap sel diambil otomatis dari header kolom oleh `Shell.tsx` (atribut `data-label`), jadi halaman tidak perlu diubah.
- **h3** memakai DM Sans Bold, bukan Lilita, karena dipakai sebagai judul kartu kecil. Lilita hanya untuk h1 (28/36) dan h2 (20/28).
- **Jam Prime** di grid dayparting memakai latar `--highlight` (Telur) dengan teks kopi (kontras 7.5:1).
- **Pratinjau TV L-Bar.** Sudut kanan bawah dikosongkan untuk logo gelap, jadi bar iklan tidak tertutup logo. Logo disembunyikan bila sel sudut lebih sempit dari 130 px. Ada label "Contoh".
- **Panel Admin** sementara memakai token terang (brief §10).
- **Landing (di luar skala brief, disengaja).** Judul hero sampai 72 px dan angka besar (nomor langkah, 80%) lebih besar dari skala dashboard, tetap Lilita One tanpa bold. Hanya halaman `/`.
- **Landing digerakkan scroll** (`Hero.tsx`, `HowItWorks.tsx`): STB bergeser ke tengah, lampunya merah ke hijau dengan cincin berputar, "STB CONNECTED!" menyala di jendela segmen muka box (warna `--highlight` meniru layar dek, **menyimpang** dari larangan highlight untuk teks atas permintaan pemilik produk), lalu "Cara kerjanya" memakai stepper rel di latar `--tv-0`; Jaringan Live berupa laptop miring berisi data di latar gelap. Dua bagian gelap ini **menyimpang** dari brief (gelap hanya untuk TV) atas permintaan pemilik produk. Rel stepper berujung bulat penuh mengikuti referensi. Mode `prefers-reduced-motion`: STB langsung menyala, semua langkah tampil.
- **Tombol masuk di beranda** memakai gaya sekunder supaya aksi utama tinggal satu.

## Kontras yang dihitung

| Pasangan | Rasio |
|---|---|
| ink / bg-page | 12.5 |
| ink-muted / bg-page, bg-card, bg-sunken | 6.2 / 6.7 / 5.5 |
| putih / accent (tombol utama) | 5.2 |
| accent / bg-card (tombol sekunder, tautan) | 5.1 |
| ok / bg-card | 5.0 |
| err / err-bg | 5.3 |
| warn-ink / warn-bg | 6.3 |
| ink-muted / line (tombol nonaktif) | 4.6 |
| tv-text / tv-1 | 15.7 |
- **Ekonomi 80/20** (`Economy.tsx`): panel dua blok warna (`--accent` Host, `--highlight` Platform, teks `--ink`) bergeser dari sama besar ke 80/20; angka baru muncul saat bergeser supaya tidak pernah menulis 50%. Porsi warna di luar takaran brief, atas permintaan pemilik produk.
- **Navbar melayang** (semua halaman): kapsul gelap dengan tautan dan tombol berbentuk pil, tombol masuk berwarna `--accent`. **Menyimpang** dari brief (header terang, tombol tidak pil) mengikuti referensi pemilik produk.
- **Tombol** berbentuk pil (menyimpang dari brief, atas permintaan pemilik produk). Saat hover atau ditekan warna meluncur dari kiri ke kanan. Judul h1 sampai h4 memakai huruf awal kapital di tiap kata.
