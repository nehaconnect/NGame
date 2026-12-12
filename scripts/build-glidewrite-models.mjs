import { writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractBitmapFeatures } from '../src/input/glidewrite/features.js';

const ALPHA_EN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ES_EXTRA = 'ÁÉÍÓÚÜÑ';

const HI_VOWELS = ['अ', 'आ', 'इ', 'ई', 'उ', 'ऊ', 'ऋ', 'ए', 'ऐ', 'ओ', 'औ'];
const HI_CONSONANTS = [
  'क', 'ख', 'ग', 'घ', 'ङ',
  'च', 'छ', 'ज', 'झ', 'ञ',
  'ट', 'ठ', 'ड', 'ढ', 'ण',
  'त', 'थ', 'द', 'ध', 'न',
  'प', 'फ', 'ब', 'भ', 'म',
  'य', 'र', 'ल', 'व', 'श', 'ष', 'स', 'ह',
  'क्ष', 'त्र', 'ज्ञ', 'ड़', 'ढ़'
];
const HI_MATRA_BASE = ['क', 'ख', 'ग', 'च', 'ज', 'त', 'द', 'न', 'प', 'ब', 'भ', 'म', 'य', 'र', 'ल', 'व', 'श', 'स', 'ह'];
const HI_MATRAS = ['ा', 'ि', 'ी', 'ु', 'ू', 'े', 'ो'];

// Broad general Korean syllabary frequency table (independent of any game word pool)
const KO_SYLLABLES = (
  '가 각 간 갈 감 갑 강 개 거 건 걸 검 것 게 겨 격 견 결 경 계 고 곡 곤 골 공 과 관 광 교 구 국 군 굴 권 귀 규 그 극 근 글 금 급 기 김 ' +
  '나 낙 난 날 남 납 낭 내 너 네 녀 년 노 녹 논 농 뇌 누 눈 뉴 느 능 니 ' +
  '다 단 달 담 답 당 대 더 덕 도 독 돈 돌 동 두 뒤 드 등 디 ' +
  '라 락 란 람 랑 래 량 러 럭 런 럼 레 려 력 련 령 로 록 론 료 루 류 르 리 린 ' +
  '마 막 만 말 망 매 맥 머 먹 메 면 명 모 목 몸 몽 무 문 물 미 민 밀 ' +
  '바 박 반 발 밤 밥 방 배 백 버 번 벌 범 법 베 벽 변 별 병 보 복 본 봄 부 북 분 불 비 빈 ' +
  '사 산 살 삼 상 새 색 생 서 석 선 설 성 세 소 속 손 송 수 숙 순 술 숲 쉬 스 슬 습 시 식 신 실 심 십 ' +
  '아 악 안 알 암 압 앙 애 약 양 어 억 언 얼 엄 업 에 여 역 연 열 염 영 예 오 옥 온 올 옹 와 완 왕 왜 외 요 용 우 운 울 원 월 위 유 육 윤 율 으 은 을 음 응 이 익 인 일 임 입 잉 ' +
  '자 작 잔 잘 잠 장 재 저 적 전 절 점 정 제 조 존 졸 종 좌 주 준 줄 중 즉 지 직 진 질 짐 집 ' +
  '차 착 찬 창 채 책 처 척 천 철 청 체 초 최 추 축 출 충 취 치 침 ' +
  '카 케 코 크 키 타 탄 탈 탐 태 터 테 토 통 투 트 특 ' +
  '파 판 팔 패 퍼 편 평 포 표 푸 품 풍 프 피 필 ' +
  '하 학 한 할 함 합 항 해 핵 행 허 현 혈 협 형 혜 호 혹 혼 홍 화 확 환 활 황 회 효 후 훈 휴 흐 흥 희 히 ' +
  'ㄱ ㄴ ㄷ ㄹ ㅁ ㅂ ㅅ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ ㅏ ㅑ ㅓ ㅕ ㅗ ㅛ ㅜ ㅠ ㅡ ㅣ'
).trim().split(/\s+/);

function buildSpec() {
  const en = [];
  for (const ch of ALPHA_EN) {
    en.push({ lang: 'en', glyph: ch, label: ch });
    en.push({ lang: 'en', glyph: ch.toLowerCase(), label: ch });
  }
  const es = [...en.map(x => ({ ...x, lang: 'es' }))];
  for (const ch of ES_EXTRA) {
    es.push({ lang: 'es', glyph: ch, label: ch });
    es.push({ lang: 'es', glyph: ch.toLowerCase(), label: ch });
  }
  const hi = [];
  for (const v of HI_VOWELS) hi.push({ lang: 'hi', glyph: v, label: v });
  for (const c of HI_CONSONANTS) hi.push({ lang: 'hi', glyph: c, label: c });
  for (const c of HI_MATRA_BASE) {
    for (const m of HI_MATRAS) hi.push({ lang: 'hi', glyph: c + m, label: c + m });
  }
  const ko = Array.from(new Set(KO_SYLLABLES)).map(s => ({ lang: 'ko', glyph: s, label: s }));
  return { en, es, hi, ko };
}

function main() {
  const specs = buildSpec();
  const outDir = 'src/input/glidewrite/models';
  mkdirSync(outDir, { recursive: true });
  const temp = join(tmpdir(), `ngame-gw-${Date.now()}`);
  mkdirSync(temp, { recursive: true });

  try {
    for (const [lang, items] of Object.entries(specs)) {
      const inJson = join(temp, `${lang}-in.json`);
      const outJson = join(temp, `${lang}-out.json`);
      writeFileSync(inJson, JSON.stringify(items), 'utf8');
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/render-glyphs.ps1', '-InputJsonPath', inJson, '-OutputJsonPath', outJson],
        { stdio: 'pipe' }
      );
      const rendered = JSON.parse(readFileSync(outJson, 'utf8').replace(/^\uFEFF/, ''));
      const templates = rendered.map(entry => {
        const mask = entry.rows.map(r => [...r].map(c => c === '1'));
        const feat = extractBitmapFeatures(mask, lang === 'ko' ? 3 : 2);
        return { l: entry.label, d: feat.density, o: feat.dir, m: feat.meta };
      });
      if (lang === 'en' || lang === 'es') {
        const serifI = [
          '1111111111',
          '1111111111',
          '0000110000',
          '0000110000',
          '0000110000',
          '0000110000',
          '0000110000',
          '0000110000',
          '0000110000',
          '0000110000',
          '1111111111',
          '1111111111'
        ].map(r => [...r].map(c => c === '1'));
        const featI = extractBitmapFeatures(serifI, 3);
        templates.push({ l: 'I', d: featI.density, o: featI.dir, m: featI.meta });
      }
      const modSrc = `// Auto-generated geometric script prototypes for GlideWrite (${lang}).\nexport default ${JSON.stringify(templates)};\n`;
      writeFileSync(`${outDir}/${lang}.js`, modSrc, 'utf8');
      console.log(`Built GlideWrite ${lang} model: ${templates.length} templates (${(modSrc.length / 1024).toFixed(1)} KB)`);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

main();
