from django.db import migrations, models


def existing_users_done(apps, schema_editor):
    # People who already have an account are never asked retroactively.
    apps.get_model("accounts", "User").objects.update(name_prompt_done=True)


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0005_linkrequest"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="name_prompt_done",
            field=models.BooleanField(default=False),
        ),
        migrations.RunPython(existing_users_done, migrations.RunPython.noop),
    ]
