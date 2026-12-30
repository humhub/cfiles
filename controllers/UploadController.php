<?php

/**
 * @link https://www.humhub.org/
 * @copyright Copyright (c) 2015 HumHub GmbH & Co. KG
 * @license https://www.humhub.com/licences
 */

namespace humhub\modules\cfiles\controllers;

use humhub\modules\content\models\Content;
use Yii;
use yii\web\HttpException;
use humhub\components\ActiveRecord;
use humhub\modules\cfiles\actions\UploadAction;
use humhub\modules\cfiles\permissions\WriteAccess;
use humhub\modules\cfiles\models\File;
use humhub\modules\file\models\File as ModelFile;

/**
 * Description of BrowseController
 *
 * @author luke, Sebastian Stumpf
 */
class UploadController extends BrowseController
{
    /**
     * @inheritdoc
     */
    protected function getAccessRules()
    {
        return [
            ['permission' => [WriteAccess::class]],
        ];
    }

    public function actions()
    {
        return [
            'index' => ['class' => UploadAction::class],
        ];
    }

    public function actionImport($fid)
    {
        $guids = Yii::$app->request->post('guids');
        $guids = is_string($guids) ? array_map(trim(...), explode(',', $guids)) : $guids;

        if (!is_array($guids)) {
            throw new HttpException(400);
        }

        $folder = $this->getCurrentFolder();

        $errors = [];

        foreach ($guids as $guid) {
            $cFile = ModelFile::findOne(['guid' => $guid]);

            // Only a file of the current user that is not attached to a record yet, e.g. created by a file handler
            if (!$cFile || $cFile->isAssigned() || $cFile->created_by != Yii::$app->user->id) {
                $error = Yii::t('CfilesModule.base', 'Could not import file with guid {guid}. File not found', ['guid' => $guid]);
                $errors[] = $error;
                Yii::error($error);
                continue;
            }

            $cFile->show_in_stream = false;

            $file = new File($this->contentContainer);
            $file->setFileContent($cFile);
            $folder->moveItem($file);

            $file->visibility = Content::VISIBILITY_PRIVATE;
            $file->save();

            if ($file->hasErrors()) {
                $errors[] = $this->actionResponseError($file);
            }

            if ($file->baseFile->hasErrors()) {
                $errors[] = $this->actionResponseError($file->baseFile);
            }
        }

        if ($errors) {
            array_unshift($errors, Yii::t('CfilesModule.base', 'Some files could not be imported: '));
        }

        return $this->asJson(['success' => empty($errors), 'errors' => $errors]);
    }

    public function actionResponseError(ActiveRecord $record)
    {
        $errorMsg = Yii::t('CfilesModule.base', 'Some files could not be imported: ');
        foreach ($record->getErrors() as $errors) {
            foreach ($errors as $error) {
                $errorMsg .= $error . ' ';
            }
        }
    }
}
