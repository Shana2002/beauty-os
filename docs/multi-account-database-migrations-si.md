# BeautyOS දත්ත සමුදා යාවත්කාලීන කිරීම

එක් එක් සැලෝනයට වෙනම Supabase ව්‍යාපෘතියක් තිබිය යුතුයි. පහත පියවර මුලින්ම පරීක්ෂණ පරිසරයේ කරන්න. [සම්පූර්ණ සැකසුම්, අවසර සහ උදාහරණ](multi-account-database-migrations.md) බලන්න.

## මුල් සැකසුම

1. GitHub හි **Settings → Environments** යටතේ `staging` සහ `production` වෙන් කර තබන්න. විශ්වාසදායක ශාඛාවට පමණක් අවසර දෙන්න. `production` සඳහා අනුමැතිය අනිවාර්ය කරන්න.
2. **Settings → Secrets and variables → Actions → Variables** යටතේ `BEAUTYOS_RELEASE_BRANCH` අගයට අනුමත ශාඛාවේ නම දෙන්න. දැනට `BEAUTYOS_DATABASE_RELEASES` සහ `BEAUTYOS_RELEASES` හිස්ව තබන්න.
3. එක් එක් Supabase ගිණුමේ **Access Tokens** වෙත ගොස් අදාළ ව්‍යාපෘතියට පමණක් සීමා කළ token එකක් සාදන්න. සාමාන්‍ය යාවත්කාලීන සඳහා **Project settings** සහ **Connection pooling** කියවීමටත් **Database** කියවීමට හා ලිවීමටත් අවසර දෙන්න.
4. එක් එක් GitHub Environment එකේ `SHOP_MIGRATION_CREDENTIALS` රහසට [JSON ආකෘතිය](multi-account-database-migrations.md#create-and-register-a-scoped-token) අනුව සැලෝන එකතු කරන්න. යතුර ලෙස නිවැරදි project reference එක භාවිත කරන්න. පරිසරය, සංවිධානයේ slug එක, කලාපය සහ token එක පරීක්ෂා කරන්න. සාමාන්‍යයෙන් දත්ත සමුදා මුරපදය අවශ්‍ය නැහැ.
5. අදාළ පරිසරයේ `OPS_REDIS_URL`, `OPS_REDIS_TOKEN`, `GLOBAL_CONFIG_WRITE_TOKEN`, `VERCEL_ORG_ID` රහස් සකසන්න. `CONFIRM_SHOP_ENV`, `BASE_DOMAIN`, `GLOBAL_CONFIG_ID`, `CANARY_REF` විචල්‍ය සකසන්න. `CANARY_REF` යනු මුලින්ම යාවත්කාලීන කරන සක්‍රිය ව්‍යාපෘතියයි. මුලදී `MIGRATION_BATCH_SIZE=1` යොදන්න.
6. `staging` සඳහා පමණක් `STAGING_ACCOUNTS` රහසට වෙනම පරීක්ෂණ ව්‍යාපෘති දෙකක සේවක ගිණුම් එක් කරන්න. එකම පරීක්ෂණ ඊමේල් ලිපිනය සහ වෙනස් මුරපද භාවිත කරන්න. දෙකෙහිම `STAGE-OIL` තොගය සූදානම් කරන්න. මෙම පරීක්ෂණයේදී විකුණුම් සටහන් වන නිසා සැබෑ පාරිභෝගික දත්ත භාවිත නොකරන්න.

## යාවත්කාලීන කිරීම

1. **GitHub Actions → CI → Run workflow** හරහා අනුමත ශාඛාව, `preview` සහ `staging` තෝරන්න. පසුව `production` සඳහාත් `preview` ධාවනය කරන්න. මෙහිදී සැලෝන දත්ත වෙනස් නොවේ.
2. **Operator → Database migrations** විවෘත කර **Refresh status** සහ **Details** මඟින් සියලු සැලෝන පරීක්ෂා කරන්න. එක සැලෝනයක හෝ අවසර, අනන්‍යතාව හෝ ඉතිහාසය වැරදි නම් යාවත්කාලීන කිරීම නවතී.
3. `BEAUTYOS_DATABASE_RELEASES=staging` යොදා පරීක්ෂණ පරිසරයේ අත්හදා බලන්න. දැනටමත් GitHub වෙත එක් කළ වෙනස්කම් යෙදීමට `database` ක්‍රියාව තෝරන්න.
4. උපස්ථය නැවත පිහිටුවා පරීක්ෂා කළ පසු සහ අනුමැතිය ලැබුණු පසු පමණක් `BEAUTYOS_DATABASE_RELEASES=enabled` යොදන්න. ඉන්පසු අනුමත ශාඛාවට නව SQL migration එකක් යැවූ විට මුලින් පරීක්ෂණ පරිසරයත් පසුව සජීවී පරිසරයත් යාවත්කාලීන වේ. යෙදුම් නිකුත් කිරීමට අවශ්‍ය නැතිනම් `BEAUTYOS_RELEASES` හිස්ව තබන්න.
5. නව සැලෝනයක් එක් කරන විට පවතින රහස් මකා නොදමා නව project reference එකට අදාළ තොරතුරු පමණක් එකතු කරන්න. කිසිම රහසක් Git, Vercel Global Config, QR කේත හෝ යෙදුම් තුළ තබන්න එපා.

## දෝෂයක් ඇති වුවහොත්

**Workflow run** සහ **Details** බලන්න. දැනටමත් සාර්ථක වූ දත්ත සමුදා නැවත සකස් නොකරන්න. හේතුව නිවැරදි කර එම Git commit එකටම `retry` හෝ **Re-run jobs** භාවිත කරන්න. පැරණි ක්‍රියාව නතර වී ඇති බව තහවුරු කර [ප්‍රතිසාධන පියවර](multi-account-database-migrations.md#partial-release-runbook) අනුගමනය කරන්න. ඉහළ අවදානම් වෙනස්කම් සඳහා අත්සන් කළ උපස්ථ සාක්ෂි අවශ්‍යයි. ස්වයංක්‍රීයව සියලු සැලෝන පෙර තත්ත්වයට පත් කිරීමක් සිදු නොවේ.
