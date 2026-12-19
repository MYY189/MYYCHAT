from django.db import migrations, models

import postkit.codes


def backfill(apps, schema_editor):
    Model = apps.get_model("spaces", "SpacePost")
    used = set()
    for row in Model._base_manager.all().only("id"):
        code = postkit.codes.new_space_code()
        while code in used:
            code = postkit.codes.new_space_code()
        used.add(code)
        Model._base_manager.filter(pk=row.pk).update(code=code)


class Migration(migrations.Migration):
    dependencies = [("spaces", "0004_space_avatar_space_banner")]
    operations = [
        migrations.AddField("spacepost", "code", models.CharField(max_length=12, null=True, editable=False)),
        migrations.RunPython(backfill, migrations.RunPython.noop),
        migrations.AlterField("spacepost", "code", models.CharField(max_length=12, unique=True, default=postkit.codes.new_space_code, editable=False)),
    ]
