<?php

namespace cfiles\functional;

use cfiles\FunctionalTester;
use humhub\modules\cfiles\models\File;
use humhub\modules\cfiles\models\Folder;
use humhub\modules\content\models\Content;
use humhub\modules\file\models\File as BaseFile;
use humhub\modules\post\models\Post;
use humhub\modules\space\models\Space;
use humhub\modules\user\models\User;
use PHPUnit\Framework\Assert;
use Yii;

class ImportCest
{
    public function testOwnUnassignedFileIsImported(FunctionalTester $I)
    {
        $root = $this->prepare($I);
        $file = $this->createFile('User1');

        Assert::assertTrue($this->import($I, $root->id, $file)['success']);

        $file->refresh();
        Assert::assertSame(File::class, $file->object_model);
        Assert::assertSame($root->id, File::findOne($file->object_id)->parent_folder_id);
    }

    public function testFileOfAnotherRecordIsNotImported(FunctionalTester $I)
    {
        $root = $this->prepare($I);

        foreach (['Admin', 'User1'] as $creator) {
            $file = $this->createFile($creator);
            $file->updateAttributes(['object_model' => Post::class, 'object_id' => 1]);

            Assert::assertFalse($this->import($I, $root->id, $file)['success'], $creator);

            $file->refresh();
            Assert::assertSame(Post::class, $file->object_model, $creator);
            Assert::assertSame(1, (int)$file->object_id, $creator);
        }
    }

    public function testUnassignedFileOfAnotherUserIsNotImported(FunctionalTester $I)
    {
        $root = $this->prepare($I);
        $file = $this->createFile('Admin');

        Assert::assertFalse($this->import($I, $root->id, $file)['success']);

        $file->refresh();
        Assert::assertEmpty($file->object_model);
    }

    public function testFolderOfAnotherSpaceIsNotUsed(FunctionalTester $I)
    {
        $this->prepare($I);
        $file = $this->createFile('User1');

        $I->enableModule(3, 'cfiles');
        $I->switchIdentity('Admin');
        $folder = Folder::getOrInitRoot(Space::findOne(3))->newFolder('Sample folder');
        $folder->visibility = Content::VISIBILITY_PRIVATE;
        Assert::assertTrue($folder->save());
        $I->switchIdentity('User1');

        $I->amOnSpace2('/cfiles/browse', ['fid' => $folder->id]);
        $I->dontSeeResponseCodeIs(200);

        $I->amOnSpace2('/cfiles/upload/import', ['fid' => $folder->id], ['guids' => $file->guid]);
        $I->dontSeeResponseCodeIs(200);

        $file->refresh();
        Assert::assertEmpty($file->object_model);
    }

    private function prepare(FunctionalTester $I): Folder
    {
        $I->enableModule(2, 'cfiles');
        Yii::$app->installationState->setInstalled();
        $I->switchIdentity('User1');

        return Folder::getOrInitRoot(Space::findOne(2));
    }

    private function createFile(string $creator): BaseFile
    {
        $file = new BaseFile(['file_name' => 'sample.txt', 'mime_type' => 'text/plain', 'size' => 6]);
        Assert::assertTrue($file->save());
        $file->setStoredFileContent('Sample');
        $file->updateAttributes(['created_by' => User::findOne(['username' => $creator])->id]);

        return $file;
    }

    private function import(FunctionalTester $I, int $folderId, BaseFile $file): array
    {
        $I->amOnSpace2('/cfiles/upload/import', ['fid' => $folderId], ['guids' => $file->guid]);
        $I->seeResponseCodeIs(200);

        return json_decode($I->grabPageSource(), true, 512, JSON_THROW_ON_ERROR);
    }
}
