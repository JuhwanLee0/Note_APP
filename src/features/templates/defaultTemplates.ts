import type { NoteTemplate } from './templateEngine';

export const DEFAULT_TEMPLATES: NoteTemplate[] = [
  {
    id: 'weekly-prayer',
    name: '주간 기도제목',
    description: '선교회 팀별 감사와 기도제목 기록',
    content: `# {{title}}

- **작성일**: {{date}} {{time}}
- **작성자**: {{author}}

## 감사한 일
- 

## 기도제목
- [ ] 
- [ ] 

## 연결된 사역 노트
- [[선교회 주간 회의록]]`,
  },
  {
    id: 'sermon-note',
    name: '설교 노트',
    description: '본문, 핵심 메시지, 적용 포인트 정리',
    content: `# {{title}}

- **날짜**: {{date}}
- **설교자 / 기록자**: {{author}}
- **본문 말씀**: 

## 핵심 요약
> 

## 본문 묵상
1. 
2. 

## 삶과 사역 적용
- [ ] `,
  },
  {
    id: 'meeting-minutes',
    name: '회의록',
    description: '안건, 결정사항, 후속 액션 아이템',
    content: `# {{title}}

- **일시**: {{date}} {{time}}
- **참석자**: {{author}}

## 안건
1. 

## 결정사항
- 

## 실행 항목 (Action Items)
- [ ] 담당자: / 기한: `,
  },
];
