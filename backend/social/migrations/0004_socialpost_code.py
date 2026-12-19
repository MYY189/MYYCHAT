from django.db import migrations, models

import postkit.codes


def backfill(apps, schema_editor):
    Model = apps.get_model("social", "SocialPost")
    used = set()
    for row in Model._base_manager.all().only("id"):
        code = postkit.codes.new_feed_code()
        while code in used:
            code = postkit.codes.new_feed_code()
        used.add(code)
        Model._base_manager.filter(pk=row.pk).update(code=code)


class Migration(migrations.Migration):
    dependencies = [("social", "0003_socialprofile_banner_socialprofile_banner_media_id")]
    operations = [
        migrations.AddField("socialpost", "code", models.CharField(max_length=12, null=True, editable=False)),
        migrations.RunPython(backfill, migrations.RunPython.noop),
        migrations.AlterField("socialpost", "code", models.CharField(max_length=12, unique=True, default=postkit.codes.new_feed_code, editable=False)),
    ]
