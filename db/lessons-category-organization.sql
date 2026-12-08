-- US spelling for the Lessons Learned category (follows lessons-category-nouns.sql).
UPDATE reporting_platform.lessons_learned
   SET category = regexp_replace(category, '\mOrganisation\M', 'Organization', 'g')
 WHERE category ~ '\mOrganisation\M';

-- Category "Partnership" → "Partnerships" (plural, like Communications / Operations).
UPDATE reporting_platform.lessons_learned
   SET category = regexp_replace(category, '\mPartnership\M', 'Partnerships', 'g')
 WHERE category ~ '\mPartnership\M';
